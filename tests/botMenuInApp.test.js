const test = require("node:test");
const assert = require("node:assert/strict");

require("../dist/bot/actions");
const fakeRegistrar = { onText: () => {}, on: () => {} };
require("../dist/bot/handlers/performance").registerPerformanceHandlers(fakeRegistrar);
require("../dist/bot/handlers/adminRoles").registerAdminRoleHandlers(fakeRegistrar);
require("../dist/bot/handlers/rop").registerRopHandlers(fakeRegistrar);
require("../dist/bot/handlers/teamlead").registerTeamLeadHandlers(fakeRegistrar);
require("../dist/bot/handlers/callTaskReview").registerCallTaskReviewHandlers(fakeRegistrar);

const registry = require("../dist/bot/actions/registry");
const menu = require("../dist/bot/keyboards/mainMenu");
const callbacks = require("../dist/bot/keyboards/menuCallbacks");
const router = require("../dist/bot/keyboards/labelRouter");
const help = require("../dist/bot/actions/help");
const { commandMenuFor } = require("../dist/bot/commandMenu");
const { commandsMovedToApp, menuMovedToApp } = require("../dist/miniapp/config");
const dispatch = require("../dist/bot/actions/dispatch");
const { IN_APP } = require("../dist/miniapp/inApp");
const { OPEN_APP_LABEL } = require("../dist/bot/keyboards/menuActions");
const { buildProfile } = require("../dist/miniapp/profile");
const state = require("../dist/bot/state");
const stateStore = require("../dist/bot/stateStore");
stateStore.configureStateStore(stateStore.createMemoryKeyValueStore());
const { rolesOf } = require("../dist/bot/access");

const APP = "https://a.uz/app/";
const ON = { BOT_MENU_IN_APP: "true", WEBAPP_ENABLED: "true", WEBAPP_URL: APP, WEBAPP_ROLES: "", ATTENDANCE_ENABLED: "true", BOT_KEYBOARDS_ENABLED: "true", BOT_KEYBOARDS_ROLES: "" };

const COMMANDS_ON = { ...ON, BOT_COMMANDS_IN_APP: "true" };

const access = (isAdmin, role) => {
  const manager = role ? { id: 7, name: "Aziza", role, isActive: true, teamId: 1, team: null } : null;
  return { telegramUserId: "7", isAdmin, manager, roles: rolesOf(isAdmin, manager) };
};
const people = { manager: access(false, "MANAGER"), teamlead: access(false, "TEAMLEAD"), rop: access(false, "ROP"), admin: access(true, null) };
const section = (id) => registry.SECTIONS.find((s) => s.id === id);
const rows = (who) => menu.buildMainMenu(who).keyboard.map((row) => row.map((button) => button.text));
const buttons = async (who, id) => (await callbacks.sectionKeyboard(who, section(id), 7)).inline_keyboard.flat().map((b) => b.callback_data ?? b.text);

async function withEnv(values, run) {
  const before = Object.fromEntries(Object.keys(COMMANDS_ON).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("the menu moves only with the switch, and only for people who can open the app", () => {
  assert.equal(menuMovedToApp(people.manager, ON), true);
  assert.equal(menuMovedToApp(people.manager, { ...ON, BOT_MENU_IN_APP: undefined }), false);
  assert.equal(menuMovedToApp(people.manager, { ...ON, WEBAPP_ENABLED: "false" }), false);
  assert.equal(menuMovedToApp(people.manager, { ...ON, WEBAPP_URL: "" }), false, "no address, nothing to open");
  assert.equal(menuMovedToApp(people.manager, { ...ON, WEBAPP_ROLES: "admin" }), false);
  assert.equal(menuMovedToApp(people.admin, { ...ON, WEBAPP_ROLES: "admin" }), true);
});

test("each role keeps the sections the app does not cover", () => withEnv(ON, () => {
  assert.deepEqual(rows(people.manager), [["Keldim"], ["Hisobotlar"], ["Yordam"]]);
  assert.deepEqual(rows(people.teamlead), [["Keldim"], ["Hisobotlar", "Jamoa"], ["Yordam"]]);
  assert.deepEqual(rows(people.rop), [["Keldim"], ["Hisobotlar", "Kompaniya"], ["Yordam"]]);
  assert.deepEqual(rows(people.admin), [["Hisobotlar", "Kompaniya"], ["Sinxronizatsiya"], ["Yordam"]]);
}));

test("/start opens with a menu of the person's own screens, then greets with the keyboard", () => withEnv(ON, async () => {
  const { APP_MENU_TEXT } = require("../dist/bot/keyboards/appMenu");
  const start = async (who, chatId = 7, fails = false) => {
    const sent = [];
    const bot = { setMyCommands: async () => true, sendMessage: async (_chat, text, options) => { if (fails && text === APP_MENU_TEXT) throw new Error("400"); sent.push([text, options.reply_markup]); } };
    await registry.getAction("start").run({ bot, chatId, userId: 7, access: who });
    return sent;
  };
  const [[text, markup], [, keyboard]] = await start(people.manager);
  assert.equal(text, APP_MENU_TEXT);
  assert.deepEqual(markup.inline_keyboard.map((row) => row.map((button) => button.text)), [[OPEN_APP_LABEL], ["Mening davomatim", "Maosh"], ["Qo'ng'iroqlar", "AI-murabbiy"]]);
  assert.deepEqual([markup.inline_keyboard[0][0].web_app.url, markup.inline_keyboard[1][1].web_app.url], [APP, `${APP}?screen=salary`]);
  assert.ok(keyboard.keyboard);
  for (const who of Object.values(people)) {
    const shown = (await start(who))[0][1].inline_keyboard.flat().slice(1).map((button) => new URL(button.web_app.url).searchParams.get("screen"));
    assert.deepEqual(shown.sort(), [...buildProfile(who, "").screens].sort(), "every screen has a button and no other");
  }
  const greetingOnly = async (...args) => assert.deepEqual((await start(...args)).map(([line]) => line === APP_MENU_TEXT), [false]);
  await greetingOnly(people.manager, -100);
  await greetingOnly(access(false, null));
  const warn = console.warn;
  console.warn = () => undefined;
  try { await greetingOnly(people.manager, 7, true); } finally { console.warn = warn; }
  await withEnv({ ...ON, WEBAPP_ROLES: "admin" }, () => greetingOnly(people.manager));
}));

test("someone without the app keeps the whole menu", () => withEnv({ ...ON, WEBAPP_ROLES: "admin" }, async () => {
  assert.deepEqual(rows(people.rop), [["Keldim"], ["Hisobotlar", "AI-murabbiy"], ["Kompaniya", "Feniks"], ["Davomat"], ["Yordam"]]);
  assert.ok((await buttons(people.rop, "phoenix")).includes("m:inactivity_status"));
  assert.equal(help.helpTextFor(people.rop, true).includes(help.APP_MARK), false);
  assert.equal(help.startReply(people.rop, true).text.includes(help.START_APP_HINT), false);
}));

test("no action is lost: each has a button in the bot or a screen in the app", () => withEnv(ON, async () => {
  for (const [name, who] of Object.entries(people)) {
    const shown = new Set();
    for (const { id } of registry.SECTIONS) for (const data of await buttons(who, id)) shown.add(data.split(":")[1]);
    for (const action of registry.visibleActions(who)) {
      if (action.id === "stop_ai") continue;
      assert.notEqual(shown.has(action.id), IN_APP.has(action.id) && action.id !== "keldim", `${name}: ${action.id}`);
    }
  }
}));

test("a section that moved in part ends with the way to the rest", () => withEnv(ON, async () => {
  assert.deepEqual(await buttons(people.rop, "company"), ["m:sync_stages", "m:call_status", callbacks.REST_IN_APP_LABEL]);
  assert.deepEqual(await buttons(people.teamlead, "team"), ["m:team_add", "m:team_remove", callbacks.REST_IN_APP_LABEL]);
  assert.deepEqual(await buttons(people.admin, "sync"), ["m:sync_managers", "m:sync_history"], "nothing moved, no link");
  const reports = await buttons(people.admin, "reports");
  assert.equal(reports[0], "Dashboard");
  assert.deepEqual(reports.slice(-2), ["m:analyze_deal", callbacks.REST_IN_APP_LABEL]);
  assert.equal(reports.includes("m:salary"), false);
}));

test("a tap on an old menu button leads to the app", () => withEnv(ON, async () => {
  for (const [who, id] of [[people.manager, "ai"], [people.rop, "phoenix"], [people.admin, "users"], [people.admin, "attendance"]]) {
    const sent = [];
    const bot = { sendMessage: async (chatId, text, options) => { sent.push({ text, options }); } };
    await router.handleLabelHit(bot, { chat: { id: 7 }, from: { id: 7 }, text: section(id).label }, router.resolveLabel(section(id).label), {
      pendingInput: { cancel: async () => false }, resolveAccess: async () => who,
    });
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes(callbacks.SECTION_IN_APP_TEXT), id);
    assert.deepEqual(sent[0].options.reply_markup.inline_keyboard, [[{ text: OPEN_APP_LABEL, web_app: { url: APP } }]]);
  }
  // A section that was never theirs did not move anywhere.
  const foreign = await callbacks.sectionView(people.manager, section("phoenix"), 7);
  assert.ok(foreign.text.includes(callbacks.EMPTY_SECTION_TEXT));
  assert.deepEqual(foreign.keyboard.inline_keyboard, []);
}));

test("a conversation started in the bot can still be stopped with a button", () => withEnv(ON, async () => {
  await state.aiSessions.set(7, { active: true, history: [], systemContext: "", managerId: 1, period: "day" });
  try {
    const view = await callbacks.sectionView(people.manager, section("ai"), 7);
    assert.equal(view.text, callbacks.sectionTitle(section("ai")));
    assert.equal(view.keyboard.inline_keyboard[0][0].callback_data, "m:stop_ai");
  } finally {
    await state.aiSessions.delete(7);
  }
}));

test("commands and the app itself do not change; help says what is in the app", async () => {
  const snapshot = (who) => JSON.stringify([commandMenuFor(who), buildProfile(who, "")]);
  for (const who of Object.values(people)) {
    const full = await withEnv({ ...ON, BOT_MENU_IN_APP: "" }, () => snapshot(who));
    assert.equal(await withEnv(ON, () => snapshot(who)), full);
  }
  await withEnv(ON, () => {
    const text = help.helpTextFor(people.manager, true);
    assert.ok(text.includes(help.APP_HINT));
    assert.ok(text.includes("/report - bugungi hisobot (tugma: Bugun)"));
    assert.ok(text.includes("/ask_kun - AI-murabbiy: faqat bugun (ilovada)"));
    assert.equal(text.includes("tugma: Boshlash"), false, "no button is named that is not there");
    assert.ok(text.includes("/stop_ai - AI-murabbiy rejimidan chiqish\n"));
    assert.ok(help.startReply(people.manager, true).text.includes(help.START_APP_HINT));
    assert.ok(help.startReply(people.admin, true).text.includes(help.START_APP_HINT));
    assert.equal(help.helpTextFor(people.manager, false).includes(help.APP_MARK), false, "without keyboards the texts stay as they were");
  });
});

/** Types a command the way the bot receives it; returns what ran and what was sent. */
async function type(who, id, chatType = "private") {
  const sent = [];
  let ran = false;
  const action = registry.getAction(id);
  const original = action.run;
  action.run = async () => { ran = true; };
  dispatch.configureDispatch({ claimUpdate: async () => true, resolveAccess: async () => who });
  try {
    const bot = { sendMessage: async (chatId, text, options) => { sent.push({ text, options }); } };
    await dispatch.runCommand(bot, id, { chat: { id: 7, type: chatType }, message_id: 1, from: { id: 7 } }, null);
  } finally {
    action.run = original;
  }
  return { ran, sent };
}

test("commands move only after the buttons", () => {
  assert.equal(commandsMovedToApp(people.rop, COMMANDS_ON), true);
  assert.equal(commandsMovedToApp(people.rop, ON), false);
  assert.equal(commandsMovedToApp(people.rop, { ...COMMANDS_ON, BOT_MENU_IN_APP: "" }), false);
  assert.equal(commandsMovedToApp(people.rop, { ...COMMANDS_ON, WEBAPP_ROLES: "admin" }), false);
});

test("a moved command answers with the app; what the app lacks still runs", async () => {
  await withEnv(COMMANDS_ON, async () => {
    for (const [who, id] of [[people.manager, "ask"], [people.rop, "inactivity_on"], [people.rop, "set_plan_usage"], [people.admin, "set_role"], [people.teamlead, "team"]]) {
      const { ran, sent } = await type(who, id);
      assert.equal(ran, false, id);
      assert.equal(sent[0].text, dispatch.COMMAND_IN_APP_TEXT, id);
      assert.deepEqual(sent[0].options.reply_markup.inline_keyboard, [[{ text: OPEN_APP_LABEL, web_app: { url: APP } }]]);
    }
    for (const [who, id] of [[people.manager, "report"], [people.manager, "keldim"], [people.manager, "stop_ai"], [people.rop, "inactivity_off"], [people.rop, "sync_stages"], [people.teamlead, "team_add"]]) {
      assert.equal((await type(who, id)).ran, true, id);
    }
    assert.equal((await type(people.rop, "all_rating", "group")).ran, true, "a group cannot show the app button");
    const foreign = await type(people.manager, "all_rating");
    assert.equal(foreign.ran, false);
    assert.notEqual(foreign.sent[0].text, dispatch.COMMAND_IN_APP_TEXT, "no rights is still no rights");
    assert.notEqual((await type(people.manager, "set_plan_usage")).sent[0].text, dispatch.COMMAND_IN_APP_TEXT, "nor is the hint of a foreign command sent to the app");
  });
  assert.equal((await withEnv(ON, () => type(people.manager, "ask"))).ran, true, "with the buttons gone alone, commands work");
});

test("the command list and help name only what still works in the chat", () => withEnv(COMMANDS_ON, () => {
  const names = (who) => commandMenuFor(who).map((entry) => entry.command);
  assert.deepEqual(names(people.manager), ["report", "week", "month", "period", "errors", "deal", "my_stats", "stop_ai", "keldim", "help"]);
  for (const name of ["ask", "ask_kun", "salary"]) assert.equal(names(people.manager).includes(name), false, name);
  assert.ok(names(people.rop).includes("inactivity_off"));
  assert.equal(names(people.rop).some((name) => ["inactivity_on", "all_rating", "rating_off", "plans"].includes(name)), false);
  for (const who of Object.values(people)) {
    const text = help.helpTextFor(who, true);
    assert.ok(text.includes(help.START_APP_HINT));
    assert.equal(/\/(ask|salary|set_plan|teams|managers|inactivity_on)\b/.test(text), false);
  }
}));
