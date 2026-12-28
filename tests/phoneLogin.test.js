const test = require("node:test");
const assert = require("node:assert/strict");

const { loginByPhone, phoneKey, phoneLoginEnabled } = require("../dist/services/phoneLogin");
require("../dist/bot/actions");
const help = require("../dist/bot/actions/help");
const registry = require("../dist/bot/actions/registry");
const { configurePhoneLogin, handleContact, NOT_OWN_CONTACT_TEXT } = require("../dist/bot/handlers/phoneLogin");
const { SEND_PHONE_LABEL } = require("../dist/bot/keyboards/phoneRequest");
const { rolesOf } = require("../dist/bot/access");
const { awaitingCode } = require("../dist/bot/state");

const NOW = new Date("2026-12-28T12:00:00Z");
const SHEET = { DAVOMAT_API_URL: "https://sheet.example/exec", DAVOMAT_API_KEY: "secret" };
const PHONE = "998901234567";
const manager = (over = {}) => ({ id: 7, name: "Aziz 104 pbx", isActive: true, ...over });

function database(staff, links = []) {
  return {
    links,
    staffMember: { findMany: async () => staff },
    telegramLink: {
      findMany: async ({ where: { OR: [own, managers] } }) => links.filter((link) => (
        (link.telegramUserId === own.telegramUserId && link.status === "used") || (link.managerId === managers.managerId && managers.status.in.includes(link.status))
      )),
      updateMany: async ({ where, data }) => { for (const link of links) if (link.telegramUserId === where.telegramUserId) Object.assign(link, data); },
      update: async ({ where, data }) => Object.assign(links.find((link) => link.id === where.id), data),
      create: async ({ data }) => links.push({ id: 100, ...data }),
    },
    $transaction: (steps) => Promise.all(steps),
  };
}
const login = (db, over = {}) => loginByPhone({ telegramUserId: "55", phone: PHONE, ...over }, { db, generateCode: async () => "111111", now: NOW });
const link = (over) => ({ id: 1, managerId: 7, telegramUserId: null, status: "issued", oneTimeCode: "222222", ...over });

test("numbers are compared by their last nine digits", () => {
  for (const phone of ["998901234567", "+998 90 123-45-67", "901234567"]) assert.equal(phoneKey(phone), "901234567");
  for (const phone of [null, "", "1234567", "yo'q"]) assert.equal(phoneKey(phone), null);
  assert.equal(phoneLoginEnabled({}), false);
  assert.equal(phoneLoginEnabled(SHEET), true);
});

test("a known number uses up the waiting code, or opens a link of its own", async () => {
  const waiting = database([{ phone: "+998 90 123 45 67", manager: manager() }], [link(), link({ id: 2, managerId: 9, status: "expired", telegramUserId: "55" })]);
  assert.deepEqual(await login(waiting), { kind: "linked", name: "Aziz" });
  assert.deepEqual(waiting.links.map(({ status, telegramUserId }) => [status, telegramUserId]), [["used", "55"], ["expired", null]]);
  assert.deepEqual(await login(waiting), { kind: "linked", name: "Aziz" }, "sharing it twice is harmless");
  assert.equal(waiting.links.length, 2);

  const fresh = database([{ phone: PHONE, manager: manager() }]);
  await login(fresh);
  assert.deepEqual(fresh.links, [{ id: 100, managerId: 7, telegramUserId: "55", status: "used", usedAt: NOW, oneTimeCode: "111111" }]);
});

test("nobody gets in by a number that does not lead to one free, active manager", async () => {
  const row = { phone: PHONE, manager: manager() };
  const cases = [
    [database([]), "unknown"], [database([{ phone: null, manager: manager() }]), "unknown"], [database([row, { phone: "901234567", manager: null }]), "ambiguous"],
    [database([{ phone: PHONE, manager: null }]), "unmatched"], [database([{ phone: PHONE, manager: manager({ isActive: false }) }]), "inactive"],
    [database([row], [link({ status: "used", telegramUserId: "99" })]), "taken"], [database([row], [link({ managerId: 8, status: "used", telegramUserId: "55" })]), "other_person"],
  ];
  for (const [db, kind] of cases) {
    const before = structuredClone(db.links);
    assert.deepEqual(await login(db), { kind });
    assert.deepEqual(db.links, before, kind);
  }
  assert.deepEqual(await login(database([{ phone: "12", manager: manager() }]), { phone: "12" }), { kind: "unknown" });
});

const access = (isAdmin, linked) => ({ telegramUserId: "55", isAdmin, manager: linked, roles: rolesOf(isAdmin, linked) });

function withSheet(t) {
  const before = { ...process.env };
  t.after(() => { for (const key of Object.keys(SHEET)) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; });
  Object.assign(process.env, SHEET);
}

test("only the sender's own contact counts", async (t) => {
  withSheet(t);
  t.mock.method(console, "log", () => undefined);
  const sent = [], asked = [];
  const bot = { sendMessage: async (chatId, text, options) => sent.push([text, options]), setMyCommands: async () => true, setChatMenuButton: async () => true };
  let who = access(false, null);
  let result = { kind: "linked", name: "Aziz" };
  configurePhoneLogin({
    claimUpdate: async () => true, resolveAccess: async () => who, onLinked: async () => undefined, loginByPhone: async (input) => { asked.push(input); return result; },
  });
  const contact = (over = {}, message = {}) => handleContact(bot, {
    message_id: 1, chat: { id: 55, type: "private" }, from: { id: 55 }, contact: { phone_number: PHONE, user_id: 55, ...over }, ...message,
  });
  await contact({ user_id: 56 });
  await contact({ user_id: undefined });
  await contact({}, { forward_date: 1 });
  assert.deepEqual([asked.length, sent.map(([text]) => text)], [0, Array(3).fill(NOT_OWN_CONTACT_TEXT)]);
  await contact({}, { chat: { id: -5, type: "group" } });
  who = access(false, { id: 7, role: "MANAGER", isActive: true, teamId: null });
  await contact({ user_id: 56 });
  assert.equal(sent.length, 3, "a group, and a client's contact from someone who is in, are left alone");

  awaitingCode.add(55);
  await contact();
  assert.deepEqual(asked, [{ telegramUserId: "55", phone: PHONE }]);
  assert.match(sent[3][0], /Aziz sifatida kirdingiz/);
  assert.equal(awaitingCode.has(55), false);
  who = access(false, null);
  result = { kind: "unmatched" };
  await contact();
  assert.match(sent[4][0], /bog'lanmagan/);
  assert.ok(!console.log.mock.calls.some((call) => call.arguments.join(" ").includes("901234567")), "the number stays out of the log");
  delete process.env.DAVOMAT_API_KEY;
  await contact();
  assert.equal(sent.length, 5, "off without the spreadsheet");
});

test("/start offers the button in a private chat once numbers are available", async (t) => {
  const start = async (chatId) => {
    const sent = [];
    const bot = { sendMessage: async (_chat, text, options) => sent.push([text, options.reply_markup]), setMyCommands: async () => true };
    await registry.getAction("start").run({ bot, chatId, userId: 55, access: access(false, null) });
    awaitingCode.delete(55);
    return sent[0];
  };
  assert.deepEqual(await start(55), [help.START_CODE_PROMPT_TEXT, { remove_keyboard: true }]);
  withSheet(t);
  const [text, markup] = await start(55);
  assert.equal(text, help.START_PHONE_PROMPT_TEXT);
  assert.deepEqual(markup.keyboard, [[{ text: SEND_PHONE_LABEL, request_contact: true }]]);
  assert.deepEqual(await start(-5), [help.START_CODE_PROMPT_TEXT, { remove_keyboard: true }], "Telegram refuses the button in a group");
  assert.equal(help.startReply(access(true, null)).text, help.START_ADMIN_TEXT);
});
