const test = require("node:test");
const assert = require("node:assert/strict");

process.env.ATTENDANCE_ENABLED = "1";
require("../dist/bot/actions");
const handlers = require("../dist/bot/handlers/attendance");
const registry = require("../dist/bot/actions/registry");
const menu = require("../dist/bot/keyboards/mainMenu");
const rules = require("../dist/services/attendance");
const store = require("../dist/services/attendanceStore");
const { rolesOf } = require("../dist/bot/access");

const WORK = { start: 540, end: 1080 }; // 09:00-18:00
const WEEK = [WORK, WORK, WORK, WORK, WORK, { start: 600, end: 900 }, null];
const at = (date, time) => new Date(`${date}T${time}:00+05:00`);
const TUESDAY = "2026-12-22";
const OFFICE = { id: 1, name: "Bosh ofis", latitude: 41.311081, longitude: 69.240562, radiusMeters: 200 };
const INSIDE = { latitude: 41.3115, longitude: 69.2406 };
const FAR = { latitude: 41.35, longitude: 69.24 };

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

test("a day belongs to Tashkent, not to UTC", () => {
  assert.equal(rules.localDate(new Date("2026-12-21T18:59:59Z")), "2026-12-21");
  assert.equal(rules.localDate(new Date("2026-12-21T19:00:00Z")), TUESDAY);
  assert.equal(rules.localMinute(new Date("2026-12-21T19:00:00Z")), 0);
  assert.equal(rules.atLocal(TUESDAY, 545).toISOString(), "2026-12-22T04:05:00.000Z");
  assert.equal(rules.weekdayOf(TUESDAY), 1);
  assert.equal(rules.weekdayOf("2026-12-27"), 6);
  assert.equal(rules.monthDates("2028-02").length, 29);
  assert.deepEqual([rules.monthDates("2026-12")[0], rules.monthDates("2026-12").at(-1)], ["2026-12-01", "2026-12-31"]);
  assert.equal(rules.isLocalDate("2026-02-30"), false);
  assert.equal(rules.isLocalDate(TUESDAY), true);
});

test("a day's state follows the schedule, the grace period and the clock", () => {
  const state = (over) => {
    const { status, lateMinutes } = rules.dayState({
      date: TUESDAY, now: at(TUESDAY, "12:00"), versions: [{ effectiveFrom: "2026-12-01", days: WEEK }], dayOff: false, arrivedAt: null, graceMinutes: 10, ...over,
    });
    return [status, lateMinutes];
  };
  assert.deepEqual(state({ arrivedAt: at(TUESDAY, "08:50") }), ["on_time", null]);
  assert.deepEqual(state({ arrivedAt: at(TUESDAY, "09:10") }), ["on_time", null], "the last minute of grace");
  assert.deepEqual(state({ arrivedAt: at(TUESDAY, "09:11") }), ["late", 11]);
  assert.deepEqual(state({ now: at(TUESDAY, "09:10") }), ["waiting", null]);
  assert.deepEqual(state({ now: at(TUESDAY, "09:11") }), ["absent", null]);
  assert.deepEqual(state({ date: "2026-12-23" }), ["planned", null]);
  assert.deepEqual(state({ date: "2026-12-20" }), ["off", null], "Sunday");
  assert.deepEqual(state({ dayOff: true }), ["off", null]);
  assert.deepEqual(state({ dayOff: true, arrivedAt: at(TUESDAY, "15:00") }), ["on_time", null], "nobody is late on a day off");
  assert.deepEqual(state({ date: "2026-11-30" }), ["unscheduled", null], "before the first schedule");
});

test("a new schedule does not rewrite the days before it", () => {
  const versions = [
    { effectiveFrom: TUESDAY, days: Array(7).fill({ start: 600, end: 1080 }) },
    { effectiveFrom: "2026-12-01", days: WEEK },
  ];
  assert.equal(rules.shiftOn(versions, "2026-12-21").start, 540);
  assert.equal(rules.shiftOn(versions, TUESDAY).start, 600);
});

test("distance decides whether a point is at the office; radii are respected", () => {
  assert.ok(Math.abs(rules.distanceMeters({ latitude: 41, longitude: 69 }, { latitude: 42, longitude: 69 }) - 111_195) < 50);
  assert.equal(rules.nearestOffice(INSIDE, []), null);
  assert.equal(rules.nearestOffice(INSIDE, [OFFICE]).inside, true);
  assert.equal(rules.nearestOffice(FAR, [OFFICE]).inside, false);
  // A small office nearby must not hide a wide one the person is already in.
  const wide = { id: 2, name: "Kampus", latitude: 41.32, longitude: 69.24, radiusMeters: 5_000 };
  assert.deepEqual([rules.nearestOffice(FAR, [OFFICE, wide]).office.id, rules.nearestOffice(FAR, [OFFICE, wide]).inside], [2, true]);
});

// ---------------------------------------------------------------------------
// Store, over a small in-memory stand-in for the tables
// ---------------------------------------------------------------------------

function fakeDatabase({ offices = [OFFICE], schedules = [], settings = [], managers = [] } = {}) {
  const tables = { schedules: [...schedules], checkIns: [], daysOff: [], reminders: [] };
  const same = (row, { managerId, date }) => row.managerId === managerId && row.date === date;
  const inWhere = (row, { managerId, date }) => managerId.in.includes(row.managerId) && row.date >= date.gte && row.date <= date.lte;
  const daily = (name) => ({
    findUnique: async ({ where }) => tables[name].find((row) => same(row, where.managerId_date)) ?? null,
    findUniqueOrThrow: async ({ where }) => tables[name].find((row) => same(row, where.managerId_date)),
    findMany: async ({ where }) => tables[name].filter((row) => inWhere(row, where)),
    createMany: async ({ data }) => {
      const fresh = data.filter((row) => !tables[name].some((other) => same(other, row)));
      tables[name].push(...fresh);
      return { count: fresh.length };
    },
    deleteMany: async ({ where }) => { tables[name] = tables[name].filter((row) => !same(row, where)); },
    create: async ({ data }) => { tables[name].push(data); },
  });
  return {
    tables,
    attendanceOffice: { findMany: async () => offices },
    attendanceSetting: { findMany: async () => settings },
    attendanceSchedule: {
      findMany: async ({ where }) => tables.schedules.filter((row) => where.managerId.in.includes(row.managerId) && row.effectiveFrom <= where.effectiveFrom.lte),
      deleteMany: async ({ where }) => {
        tables.schedules = tables.schedules.filter((row) => !(where.managerId.in.includes(row.managerId) && row.effectiveFrom >= where.effectiveFrom.gte));
      },
      createMany: async ({ data }) => { tables.schedules.push(...data); },
    },
    attendanceCheckIn: daily("checkIns"),
    attendanceDayOff: daily("daysOff"),
    attendanceReminder: daily("reminders"),
    manager: { findMany: async () => managers },
    $transaction: async (steps) => Promise.all(steps),
  };
}
const scheduled = [{ managerId: 7, effectiveFrom: "2026-12-01", days: WEEK }];
const arrive = (db, point, time) => store.checkIn({ managerId: 7, point, source: "live", at: at(TUESDAY, time) }, db);

test("the first arrival of the day is kept, a later one never moves it", async () => {
  const db = fakeDatabase({ schedules: scheduled });
  const first = await arrive(db, INSIDE, "09:25");
  assert.deepEqual([first.kind, first.state.status, first.state.lateMinutes], ["accepted", "late", 25]);
  const second = await arrive(db, INSIDE, "14:00");
  assert.deepEqual([second.kind, second.arrivedAt.toISOString()], ["already", first.arrivedAt.toISOString()]);
  assert.equal(db.tables.checkIns.length, 1);
  const both = fakeDatabase({ schedules: scheduled });
  const kinds = (await Promise.all([arrive(both, INSIDE, "08:55"), arrive(both, INSIDE, "08:55")])).map((result) => result.kind).sort();
  assert.deepEqual(kinds, ["accepted", "already"], "two messages at once count once");
});

test("a point away from the office, or no office at all, records nothing", async () => {
  const db = fakeDatabase({ schedules: scheduled });
  const far = await arrive(db, FAR, "08:50");
  assert.deepEqual([far.kind, far.office.name], ["too_far", "Bosh ofis"]);
  assert.ok(far.distance > 4_000 && far.distance < 4_600);
  assert.equal((await arrive(fakeDatabase({ offices: [] }), INSIDE, "08:50")).kind, "no_office");
  assert.equal(db.tables.checkIns.length, 0);
});

test("an administrator's mark replaces what the day had, and clearing removes it", async () => {
  const db = fakeDatabase({ schedules: scheduled });
  const day = async () => (await store.loadDays([7], [TUESDAY], at(TUESDAY, "12:00"), db))[0];
  const mark = (input) => store.markDay({ managerId: 7, date: TUESDAY, setBy: "1", ...input }, db);
  assert.equal((await day()).status, "absent");
  await mark({ mark: "came", minute: 545 });
  assert.deepEqual([(await day()).status, (await day()).source, (await day()).arrivedAt], ["on_time", "admin", "2026-12-22T04:05:00.000Z"]);
  await mark({ mark: "off" });
  assert.deepEqual([(await day()).status, (await day()).arrivedAt], ["off", null]);
  await mark({ mark: "clear" });
  assert.equal((await day()).status, "absent");
});

test("saving a schedule replaces that day's and later versions, and only them", async () => {
  const db = fakeDatabase({ schedules: [...scheduled, { managerId: 7, effectiveFrom: "2027-01-01", days: [] }, { managerId: 8, effectiveFrom: "2027-01-01", days: [] }] });
  await store.saveSchedule({ managerIds: [7, 7], effectiveFrom: TUESDAY, days: WEEK, setBy: "1" }, db);
  assert.deepEqual(db.tables.schedules.map((row) => [row.managerId, row.effectiveFrom]).sort(), [[7, "2026-12-01"], [7, TUESDAY], [8, "2027-01-01"]]);
});

test("a reminder is due after the grace period and until the end of the shift, for linked managers only", async () => {
  const managers = [{ id: 7, telegramLinks: [{ telegramUserId: "777" }] }, { id: 8, telegramLinks: [] }];
  const db = fakeDatabase({ managers, schedules: [...scheduled, { ...scheduled[0], managerId: 8 }], settings: [{ key: "grace_minutes", value: "15" }] });
  const due = async (date, time) => (await store.findDueReminders(at(date, time), db)).map((item) => item.managerId);
  assert.deepEqual(await due(TUESDAY, "09:15"), []);
  assert.deepEqual(await due(TUESDAY, "09:16"), [7]);
  assert.deepEqual(await due(TUESDAY, "18:00"), []);
  assert.deepEqual(await due("2026-12-27", "10:00"), [], "Sunday is off");
  assert.equal(await store.claimReminder(7, at(TUESDAY, "09:16"), db), true);
  assert.equal(await store.claimReminder(7, at(TUESDAY, "12:00"), db), false);
});

test("broken settings fall back instead of breaking the day", async () => {
  assert.deepEqual(await store.loadSettings(fakeDatabase()), { graceMinutes: 10, liveOnly: false });
  assert.deepEqual(await store.loadSettings(fakeDatabase({ settings: [{ key: "grace_minutes", value: "abc" }, { key: "live_only", value: "1" }] })), { graceMinutes: 10, liveOnly: true });
});

// ---------------------------------------------------------------------------
// The bot
// ---------------------------------------------------------------------------

const access = (isAdmin, role) => {
  const manager = role ? { id: 7, name: "Aziz", role, isActive: true, teamId: null } : null;
  return { telegramUserId: "777", isAdmin, manager, roles: rolesOf(isAdmin, manager) };
};

function bot() {
  const listeners = {};
  const sent = [];
  const instance = {
    sent,
    onText: () => {},
    on: (event, listener) => { listeners[event] = listener; },
    sendMessage: async (chatId, text, options = {}) => { sent.push({ chatId, text, options }); },
    async send(event, over = {}) {
      listeners[event]({
        chat: { id: 777, type: "private" }, from: { id: 777 }, message_id: 1, date: at(TUESDAY, "08:55").getTime() / 1000, location: INSIDE, ...over,
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
  };
  handlers.registerAttendanceHandlers(instance);
  return instance;
}

function configure(db, { liveOnly = false, who = access(false, "MANAGER") } = {}) {
  const points = [];
  handlers.configureAttendance({
    checkIn: (input) => { points.push(input); return store.checkIn(input, db); },
    listOffices: () => store.listOffices(db),
    loadSettings: async () => ({ graceMinutes: 10, liveOnly }),
    resolveAccess: async () => who,
    claimUpdate: async () => true,
  });
  return points;
}

test("Keldim asks for the location with a button, or explains the live one when only that counts", async () => {
  const run = async () => {
    const { sent, ...rest } = bot();
    await registry.getAction("keldim").run({ bot: rest, chatId: 777 });
    return sent[0];
  };
  configure(fakeDatabase());
  const asked = await run();
  assert.equal(asked.options.reply_markup.keyboard[0][0].request_location, true);
  assert.equal(asked.options.reply_markup.keyboard[1][0].text, registry.CANCEL_LABEL);
  configure(fakeDatabase(), { liveOnly: true });
  const live = await run();
  assert.equal(live.options.reply_markup, undefined);
  assert.ok(live.text.includes(handlers.LIVE_STEPS));
  configure(fakeDatabase({ offices: [] }));
  assert.equal((await run()).text, handlers.NO_OFFICE_TEXT);
});

test("an ordinary point is accepted, unless only live ones are; a forwarded one never is", async () => {
  const points = configure(fakeDatabase({ schedules: scheduled }));
  const first = bot();
  await first.send("location", { forward_date: 1 });
  assert.equal(first.sent[0].text, handlers.FORWARDED_TEXT);
  assert.equal(points.length, 0);
  await first.send("location");
  assert.equal(first.sent[1].text, "Keldingiz: 08:55.");
  assert.ok(first.sent[1].options.reply_markup, "the menu replaces the location button");
  assert.equal(points[0].source, "point");

  const strict = configure(fakeDatabase({ schedules: scheduled }), { liveOnly: true });
  const second = bot();
  await second.send("location");
  assert.ok(second.sent[0].text.startsWith(handlers.LIVE_ONLY_TEXT));
  assert.equal(strict.length, 0);
});

test("a live location sent on the way is recorded once, on entering the office", async () => {
  const points = configure(fakeDatabase({ schedules: scheduled }), { liveOnly: true });
  const chat = bot();
  const who = { from: { id: 901 }, chat: { id: 901, type: "private" } };
  await chat.send("location", { ...who, location: { ...FAR, live_period: 3600 } });
  assert.match(chat.sent[0].text, /hali ofisda emassiz.*4,\d km/s);
  await chat.send("edited_message", { ...who, location: FAR });
  assert.equal(chat.sent.length, 1, "moves on the way stay silent");
  await chat.send("edited_message", { ...who, location: INSIDE, edit_date: at(TUESDAY, "09:20").getTime() / 1000 });
  assert.match(chat.sent[1].text, /^Keldingiz: 09:20\.\nKechikish: 20 daqiqa\.$/);
  await chat.send("edited_message", { ...who, location: INSIDE, edit_date: at(TUESDAY, "09:21").getTime() / 1000 });
  assert.equal(chat.sent.length, 2);
  assert.equal(points.length, 3, "after the arrival the database is left alone");
  assert.equal(points[2].source, "live");
});

test("locations from groups, from people who are not managers, and edited texts are ignored", async () => {
  const points = configure(fakeDatabase());
  const chat = bot();
  await chat.send("location", { chat: { id: -5, type: "group" } });
  await chat.send("edited_message", { location: undefined, text: "hi" });
  configure(fakeDatabase(), { who: access(true, null) });
  await chat.send("location");
  assert.equal(chat.sent.length, 0);
  assert.equal(points.length, 0);
});

test("each due manager is reminded once; nobody is without an office or with the feature off", async () => {
  const chat = bot();
  const claimed = new Set();
  const reminders = {
    listOffices: async () => [OFFICE],
    loadSettings: async () => ({ graceMinutes: 10, liveOnly: false }),
    findDueReminders: async () => [{ managerId: 7, telegramUserId: "777", shift: WORK }, { managerId: 8, telegramUserId: "888", shift: WORK }],
    claimReminder: async (id) => !claimed.has(id) && Boolean(claimed.add(id)),
  };
  const now = at(TUESDAY, "09:15");
  assert.equal(await handlers.sendAttendanceReminders(chat, now, reminders), 2);
  assert.equal(await handlers.sendAttendanceReminders(chat, now, reminders), 0);
  assert.match(chat.sent[0].text, /^Ish vaqtingiz 09:00 da boshlangan/);
  assert.equal(chat.sent[0].options.reply_markup.keyboard[0][0].request_location, true);
  claimed.clear();
  assert.equal(await handlers.sendAttendanceReminders(chat, now, { ...reminders, listOffices: async () => [] }), 0);
  process.env.ATTENDANCE_ENABLED = "0";
  assert.equal(await handlers.sendAttendanceReminders(chat, now, reminders), 0);
  process.env.ATTENDANCE_ENABLED = "1";
});

test("one blocked chat does not stop the other reminders", async (t) => {
  t.mock.method(console, "warn", () => {});
  const sent = [];
  const chat = { sendMessage: async (id) => { if (id === 777) throw new Error("403 blocked"); sent.push(id); } };
  const count = await handlers.sendAttendanceReminders(chat, at(TUESDAY, "09:15"), {
    listOffices: async () => [OFFICE],
    loadSettings: async () => ({ graceMinutes: 10, liveOnly: true }),
    findDueReminders: async () => ["777", "888"].map((telegramUserId, index) => ({ managerId: index, telegramUserId, shift: WORK })),
    claimReminder: async () => true,
  });
  assert.deepEqual([count, sent], [1, [888]]);
});

test("the menu has Keldim for managers and the section for those who manage, only with the flag on", () => {
  const labels = (who) => menu.buildMainMenu(who).keyboard.flat().map((button) => button.text);
  assert.equal(menu.buildMainMenu(access(false, "MANAGER")).keyboard[0][0].text, "Keldim");
  assert.equal(labels(access(false, "MANAGER")).includes("Davomat"), false);
  assert.ok(labels(access(true, null)).includes("Davomat"));
  assert.ok(labels(access(false, "ROP")).includes("Davomat"));
  assert.equal(labels(access(false, "TEAMLEAD")).includes("Davomat"), false);
  process.env.ATTENDANCE_ENABLED = "";
  assert.equal(labels(access(false, "MANAGER")).includes("Keldim"), false);
  assert.equal(labels(access(true, null)).includes("Davomat"), false);
  process.env.ATTENDANCE_ENABLED = "1";
});

test("today's list names each group and escapes names", () => {
  const people = [{ id: 1, name: "A<b>" }, { id: 2, name: "Vali" }];
  const text = handlers.formatToday([
    { managerId: 1, status: "absent", shift: WORK },
    { managerId: 2, status: "late", shift: WORK, lateMinutes: 25, arrivedAt: at(TUESDAY, "09:25").toISOString() },
  ], people);
  assert.equal(text, "<b>Bugungi davomat</b>\n\n<b>Hali kelmagan: 1</b>\nA&lt;b&gt;, ish vaqti 09:00\n\n<b>Kechikkan: 1</b>\nVali, 09:25 (25 daq)");
  assert.match(handlers.formatToday([], people), /ish jadvali belgilanmagan/);
});
