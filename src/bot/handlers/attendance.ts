import type TelegramBot from "node-telegram-bot-api";
import { attendanceEnabled, formatDistance, formatMinute, localDate, localMinute, type Shift } from "../../services/attendance";
import {
  checkIn as checkInStore,
  claimReminder,
  findDueReminders,
  listOffices as listOfficesStore,
  loadDays,
  loadPeople,
  loadSettings,
  type AttendanceDay,
  type AttendancePerson,
  type CheckInResult,
} from "../../services/attendanceStore";
import { deliverArrivalsSoon } from "../../services/staffArrivals";
import { summarizeError } from "../../services/errorSummary";
import { bold, escapeHtml } from "../../services/performanceReport";
import { hasRole, resolveAccess as resolveAccessFromDb, type Access } from "../access";
import { registerCommandActions } from "../actions/dispatch";
import { CANCEL_LABEL, defineAction } from "../actions/registry";
import { claimUpdate as claimUpdateInRedis } from "../dedupe";
import { mainMenuMarkup } from "../keyboards/mainMenu";

/**
 * "Keldim": a manager proves they are at work with a location.
 *
 * Telegram has a button for an ordinary point but none for a live location,
 * so the live one is explained in words. A live location sent on the way is
 * watched: the arrival is recorded when it enters the office radius.
 */

export const SEND_POINT_LABEL = "Joylashuvni yuborish";
export const LIVE_STEPS = [
  "Jonli joylashuvni yuborish:",
  "1. Xabar maydoni yonidagi skrepkani bosing.",
  "2. «Joylashuv» («Геопозиция») ni tanlang.",
  "3. «Jonli joylashuvni ulashish» («Транслировать геопозицию») ni bosing.",
].join("\n");
export const NO_OFFICE_TEXT = "Ofis manzili hali kiritilmagan. Administratorga murojaat qiling.";
export const FORWARDED_TEXT = "Uzatilgan (forward) joylashuv qabul qilinmaydi. O'zingiz turgan joyni yuboring.";
export const LIVE_ONLY_TEXT = "Oddiy joylashuv qabul qilinmaydi, jonlisini yuboring.";

const deps = {
  checkIn: checkInStore,
  listOffices: listOfficesStore,
  loadSettings,
  resolveAccess: resolveAccessFromDb,
  claimUpdate: claimUpdateInRedis,
};

/** Tests swap the database and Redis for fakes. */
export function configureAttendance(overrides: Partial<typeof deps>): void {
  Object.assign(deps, overrides);
}

/** What to say under a request for a location, and the keyboard that fits it. */
function locationRequest(liveOnly: boolean): { hint: string; options: TelegramBot.SendMessageOptions } {
  // A live location is not sent with a button, so the usual menu stays.
  if (liveOnly) return { hint: LIVE_STEPS, options: {} };
  return {
    hint: `Pastdagi «${SEND_POINT_LABEL}» tugmasini bosing.\n\nYoki jonli joylashuv yuboring: yo'lda bo'lsangiz, ofisga yetganingizda o'zi belgilanadi.`,
    options: {
      reply_markup: {
        keyboard: [[{ text: SEND_POINT_LABEL, request_location: true }], [{ text: CANCEL_LABEL }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    },
  };
}

export function checkInText(result: CheckInResult, live: boolean): string {
  switch (result.kind) {
    case "no_office":
      return NO_OFFICE_TEXT;
    case "too_far":
      return [
        `Siz hali ofisda emassiz: «${result.office.name}» gacha ${formatDistance(result.distance)}.`,
        live
          ? "Jonli joylashuvni o'chirmang, yetib kelganingizda o'zi belgilanadi."
          : "Yetib kelganingizda yana yuboring.",
      ].join("\n");
    default: {
      const time = formatMinute(localMinute(result.arrivedAt));
      const late = result.state.lateMinutes === null ? "" : `\nKechikish: ${result.state.lateMinutes} daqiqa.`;
      return result.kind === "accepted" ? `Keldingiz: ${time}.${late}` : `Bugun kelganingiz belgilangan: ${time}.`;
    }
  }
}

const isPrivate = (msg: TelegramBot.Message): boolean => msg.chat.type === "private";

/** Edits of a live location keep coming all day; after the arrival they say nothing new. */
const settled = new Map<number, string>();

async function handleLocation(bot: TelegramBot, msg: TelegramBot.Message, edited: boolean): Promise<void> {
  if (!attendanceEnabled() || !msg.location || !msg.from || !isPrivate(msg)) return;
  // Telegram's own time: a message that waited out a restart still counts.
  const at = new Date((edited ? msg.edit_date ?? msg.date : msg.date) * 1000);
  const userId = msg.from.id;
  if (edited && settled.get(userId) === localDate(at)) return;
  if (!edited && !(await deps.claimUpdate(msg.chat.id, msg.message_id))) return;

  const access = await deps.resolveAccess(String(userId));
  if (!hasRole(access, "manager")) return;
  const reply = async (text: string, withMenu = false): Promise<void> => {
    await bot.sendMessage(msg.chat.id, text, withMenu ? { reply_markup: mainMenuMarkup(access) } : {});
  };

  if (msg.forward_date) return reply(FORWARDED_TEXT);
  // The library's types leave this field out.
  const live = edited || (msg.location as { live_period?: number }).live_period !== undefined;
  if (!live && (await deps.loadSettings()).liveOnly) return reply(`${LIVE_ONLY_TEXT}\n\n${LIVE_STEPS}`);

  const { latitude, longitude } = msg.location;
  const result = await deps.checkIn({ managerId: access.manager!.id, point: { latitude, longitude }, source: live ? "live" : "point", at });
  const done = result.kind === "accepted" || result.kind === "already";
  if (done) settled.set(userId, localDate(at));
  if (result.kind === "accepted") deliverArrivalsSoon();
  // While the person is on the way every move is an edit; only the arrival is news.
  if (edited && result.kind !== "accepted") return;
  await reply(checkInText(result, live), done);
}

// ---------------------------------------------------------------------------
// Today's list for administrators
// ---------------------------------------------------------------------------

export function formatToday(days: readonly AttendanceDay[], people: readonly AttendancePerson[]): string {
  const names = new Map(people.map((person) => [person.id, person.name]));
  const group = (title: string, statuses: ReadonlyArray<AttendanceDay["status"]>, note: (day: AttendanceDay) => string): string[] => {
    const rows = days.filter((day) => statuses.includes(day.status));
    if (rows.length === 0) return [];
    return ["", bold(`${title}: ${rows.length}`), ...rows.map((day) => `${escapeHtml(names.get(day.managerId) ?? "")}${note(day)}`)];
  };
  const arrived = (day: AttendanceDay): string => formatMinute(localMinute(new Date(day.arrivedAt!)));
  const lines = [
    ...group("Hali kelmagan", ["absent"], (day) => `, ish vaqti ${formatMinute(day.shift!.start)}`),
    ...group("Kechikkan", ["late"], (day) => `, ${arrived(day)} (${day.lateMinutes} daq)`),
    ...group("Vaqtida kelgan", ["on_time"], (day) => `, ${arrived(day)}`),
    ...group("Ish vaqti boshlanmagan", ["waiting"], (day) => `, ${formatMinute(day.shift!.start)}`),
    ...group("Dam olishda", ["off"], () => ""),
  ];
  return [bold("Bugungi davomat"), ...(lines.length ? lines : ["", "Bugun uchun ish jadvali belgilanmagan."])].join("\n");
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export function reminderText(shift: Shift, hint: string): string {
  return `Ish vaqtingiz ${formatMinute(shift.start)} da boshlangan, lekin kelganingiz hali belgilanmagan.\nIshda bo'lsangiz, joylashuvingizni yuboring.\n\n${hint}`;
}

/** Called every few minutes; each manager hears from it once a day at most. */
export async function sendAttendanceReminders(
  bot: Pick<TelegramBot, "sendMessage">,
  now: Date = new Date(),
  store = { listOffices: listOfficesStore, findDueReminders, claimReminder, loadSettings },
): Promise<number> {
  if (!attendanceEnabled()) return 0;
  // Without an office no location can be accepted, so asking is pointless.
  if ((await store.listOffices()).length === 0) return 0;
  const due = await store.findDueReminders(now);
  if (due.length === 0) return 0;
  const { hint, options } = locationRequest((await store.loadSettings()).liveOnly);
  let sent = 0;
  for (const { managerId, telegramUserId, shift } of due) {
    if (!(await store.claimReminder(managerId, now))) continue;
    try {
      await bot.sendMessage(Number(telegramUserId), reminderText(shift, hint), options);
      sent += 1;
    } catch (error) {
      console.warn(`[Attendance] reminder to manager ${managerId} failed:`, summarizeError(error));
    }
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const canManageAttendance = (access: Access): boolean => hasRole(access, "admin", "rop");

defineAction({
  id: "keldim", section: "attendance", roles: ["manager"], label: "Keldim", enabled: attendanceEnabled,
  command: { pattern: /^\/keldim$/, usage: "/keldim", description: "ishga kelganini joylashuv bilan belgilash" },
  async run(ctx) {
    if ((await deps.listOffices()).length === 0) {
      await ctx.bot.sendMessage(ctx.chatId, NO_OFFICE_TEXT);
      return;
    }
    const { hint, options } = locationRequest((await deps.loadSettings()).liveOnly);
    await ctx.bot.sendMessage(ctx.chatId, `Ishga kelganingizni belgilash uchun joylashuvingizni yuboring.\n\n${hint}`, options);
  },
});

defineAction({
  id: "davomat", section: "attendance", roles: ["admin", "rop"], label: "Bugungi davomat", enabled: attendanceEnabled,
  command: { pattern: /^\/davomat$/, usage: "/davomat", description: "bugun kim keldi, kim kechikdi, kim kelmadi" },
  async run(ctx) {
    const now = new Date();
    const date = localDate(now);
    const people = await loadPeople(date);
    const days = await loadDays(people.map((person) => person.id), [date], now);
    await ctx.bot.sendMessage(ctx.chatId, formatToday(days, people), { parse_mode: "HTML" });
  },
});

export function registerAttendanceHandlers(bot: TelegramBot): void {
  registerCommandActions(bot, ["keldim", "davomat"]);
  const listen = (edited: boolean) => (msg: TelegramBot.Message): void => {
    void handleLocation(bot, msg, edited).catch((error) => {
      console.error("[Attendance] location failed:", summarizeError(error));
    });
  };
  bot.on("location", listen(false));
  bot.on("edited_message", listen(true));
}
