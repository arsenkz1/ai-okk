import type TelegramBot from "node-telegram-bot-api";
import { summarizeError } from "../../services/errorSummary";
import { loginByPhone as loginByPhoneInDb, phoneLoginEnabled, type PhoneLogin } from "../../services/phoneLogin";
import { resolveAccess as resolveAccessFromDb } from "../access";
import { syncCommandMenu } from "../commandMenu";
import { claimUpdate as claimUpdateInRedis } from "../dedupe";
import { sendAppMenu } from "../keyboards/appMenu";
import { mainMenuMarkup } from "../keyboards/mainMenu";
import { phoneRequestMarkup, SEND_PHONE_LABEL } from "../keyboards/phoneRequest";
import { awaitingCode } from "../state";

/** Signing in by sharing one's own contact; the six-digit code keeps working next to it. */

const deps = {
  loginByPhone: loginByPhoneInDb,
  resolveAccess: resolveAccessFromDb,
  claimUpdate: claimUpdateInRedis,
  /** The managers' Google sheet shows who is linked. */
  onLinked: async (): Promise<void> => (await import("../../services/googleSheets")).writeManagersToSheet(),
};

/** Tests swap the database and Redis for fakes. */
export function configurePhoneLogin(overrides: Partial<typeof deps>): void {
  Object.assign(deps, overrides);
}

export const NOT_OWN_CONTACT_TEXT = `Faqat o'zingizning raqamingiz qabul qilinadi. Pastdagi «${SEND_PHONE_LABEL}» tugmasini bosing.`;

const REFUSALS: Record<Exclude<PhoneLogin["kind"], "linked">, string> = {
  unknown: "Bu raqam xodimlar jadvalida topilmadi. Administratordan raqamingizni jadvalga kiritishni yoki 6 xonali kod berishni so'rang.",
  ambiguous: "Bu raqam jadvalda ikki kishiga yozilgan. Administratorga murojaat qiling.",
  unmatched: "Raqamingiz jadvalda bor, lekin hali ilovadagi xodimga bog'lanmagan. Administratorga ayting: Xodimlar, Davomat jadvali bo'limi.",
  inactive: "Bu hisob faol emas. Administratorga murojaat qiling.",
  taken: "Bu xodim boshqa Telegram orqali kirgan. Shu Telegramga o'tish uchun administratordan yangi kod so'rang.",
  other_person: "Bu Telegram boshqa xodimga bog'langan. Administratorga murojaat qiling.",
};

export async function handleContact(bot: TelegramBot, msg: TelegramBot.Message): Promise<void> {
  if (!msg.contact || !msg.from || msg.chat.type !== "private" || !phoneLoginEnabled()) return;
  if (!(await deps.claimUpdate(msg.chat.id, msg.message_id))) return;
  const telegramUserId = String(msg.from.id);
  // Telegram fills `user_id` from the number itself, so an own contact proves the number.
  const isOwn = msg.contact.user_id === msg.from.id && !msg.forward_date;
  if (!isOwn) {
    // Someone who is in may be passing a client's contact around; that is not a login.
    if ((await deps.resolveAccess(telegramUserId)).roles.size === 0) {
      await bot.sendMessage(msg.chat.id, NOT_OWN_CONTACT_TEXT, { reply_markup: phoneRequestMarkup() });
    }
    return;
  }

  const result = await deps.loginByPhone({ telegramUserId, phone: msg.contact.phone_number });
  // Without the number: it is personal.
  console.log(`[PhoneLogin] ${telegramUserId}: ${result.kind}`);
  const access = await deps.resolveAccess(telegramUserId);
  if (result.kind !== "linked") {
    // An administrator without a manager's record keeps their menu.
    await bot.sendMessage(msg.chat.id, REFUSALS[result.kind], access.roles.size > 0 ? { reply_markup: mainMenuMarkup(access) } : {});
    return;
  }
  awaitingCode.delete(msg.from.id);
  void deps.onLinked().catch((error) => console.error("[PhoneLogin] managers' sheet was not updated:", summarizeError(error)));
  await bot.sendMessage(msg.chat.id, `Tayyor! Siz ${result.name} sifatida kirdingiz.\n\nBarcha buyruqlar: /help`, { reply_markup: mainMenuMarkup(access) });
  await sendAppMenu(bot, msg.chat.id, access);
  await syncCommandMenu(bot, msg.chat.id, access);
}

export function registerPhoneLoginHandlers(bot: TelegramBot): void {
  bot.on("contact", (msg) => {
    void handleContact(bot, msg).catch(async (error) => {
      console.error("[PhoneLogin] failed:", summarizeError(error));
      await bot.sendMessage(msg.chat.id, "Hozir kirib bo'lmadi. Birozdan keyin qayta yuboring.").catch(() => undefined);
    });
  });
}
