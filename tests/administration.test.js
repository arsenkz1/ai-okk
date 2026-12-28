const test = require("node:test");
const assert = require("node:assert/strict");

const { addAdmin, appointTeamLead, changePerson, deleteTeam, removeAdmin } = require("../dist/services/administration");
const { loadChanges, recordChange } = require("../dist/services/adminChanges");
const { setPhoenixLimit, switchPhoenix } = require("../dist/services/phoenixControl");

const actor = { telegramUserId: "777", source: "app" };

/** Just enough of the database, in memory. */
function database() {
  const managers = new Map([
    [1, { id: 1, name: "Aziz 101 pbx", role: "MANAGER", teamId: 5, fixedMonthlyRate: 2_500_000n, excludeFromReports: false }],
    [2, { id: 2, name: "Lola", role: "MANAGER", teamId: null, fixedMonthlyRate: null, excludeFromReports: true }],
  ]);
  const teams = new Map([[5, { id: 5, name: "Chilonzor", teamLeadId: 9 }]]);
  const admins = new Map(), log = [], settings = new Map();
  const defined = (data) => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  return {
    managers, teams, admins, log,
    lines: () => log.map(({ action, target, before, after }) => [action, target, before, after]),
    manager: {
      findUnique: async ({ where }) => { const row = managers.get(where.id); return row ? { ...row, team: teams.get(row.teamId) ?? null } : null; },
      findMany: async ({ where }) => [...managers.values()].filter((row) => row.teamId === where.teamId),
      update: async ({ where, data }) => Object.assign(managers.get(where.id), defined(data)),
      updateMany: async ({ where, data }) => { for (const row of managers.values()) if (row.teamId === where.teamId) Object.assign(row, data); },
    },
    team: {
      findUnique: async ({ where }) => teams.get(where.id) ?? null,
      findFirst: async ({ where }) => [...teams.values()].find((team) => team.teamLeadId === where.teamLeadId) ?? null,
      create: async ({ data }) => { const team = { id: 6, ...data }; teams.set(6, team); return team; },
      delete: async ({ where }) => teams.delete(where.id),
    },
    botAdmin: {
      upsert: async ({ where, create }) => admins.set(where.telegramUserId, create),
      deleteMany: async ({ where }) => ({ count: admins.delete(where.telegramUserId) ? 1 : 0 }),
    },
    telegramLink: { findMany: async ({ where }) => (where.telegramUserId.in.includes("777") ? [{ telegramUserId: "777", manager: { name: "Dilnoza 110 pbx" } }] : []) },
    adminChange: {
      create: async ({ data }) => log.push({ id: log.length + 1, createdAt: new Date("2026-12-22T09:00:00Z"), ...data }),
      findMany: async ({ take }) => [...log].reverse().slice(0, take),
    },
    leadInactivitySetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null),
      upsert: async ({ where, update }) => settings.set(where.key, update.value),
    },
    leadInactivityWatch: { updateMany: async () => ({ count: 3 }) },
  };
}

test("a change touches only what was given and is logged with before and after", async () => {
  const db = database();
  assert.equal(await changePerson(1, { rate: 3_000_000, teamId: null, inReports: true }, actor, db), true);
  assert.deepEqual(db.managers.get(1), { id: 1, name: "Aziz 101 pbx", role: "MANAGER", teamId: null, fixedMonthlyRate: 3_000_000n, excludeFromReports: false });
  // Already in the reports: nothing changed, nothing logged.
  assert.deepEqual(db.lines(), [["team", "Aziz", "Chilonzor", null], ["rate", "Aziz", "2500000", "3000000"]]);
  assert.deepEqual([db.log[0].actorTelegramUserId, db.log[0].source], ["777", "app"]);
});

test("an unknown person or team changes nothing", async () => {
  const db = database();
  assert.equal(await changePerson(99, { role: "ROP" }, actor, db), false);
  assert.equal(await changePerson(1, { role: "ROP", teamId: 99 }, actor, db), false);
  assert.equal(db.managers.get(1).role, "MANAGER");
  assert.equal(await appointTeamLead(99, actor, db), null);
  assert.equal(await deleteTeam(99, actor, db), null);
  assert.deepEqual(db.log, []);
});

test("a new team lead gets a team once; appointed again, the same one", async () => {
  const db = database();
  assert.deepEqual(await appointTeamLead(2, actor, db), { id: 6, name: "Lola jamoasi" });
  assert.deepEqual([db.managers.get(2).role, db.managers.get(2).teamId], ["TEAMLEAD", 6]);
  assert.deepEqual(db.lines(), [["team_created", "Lola jamoasi", null, null], ["role", "Lola", "MANAGER", "TEAMLEAD"], ["team", "Lola", null, "Lola jamoasi"]]);
  assert.deepEqual(await appointTeamLead(2, actor, db), { id: 6, name: "Lola jamoasi" });
  assert.equal(db.log.length, 3);
});

test("a deleted team leaves its members without a team", async () => {
  const db = database();
  assert.deepEqual(await deleteTeam(5, actor, db), { name: "Chilonzor", members: ["Aziz 101 pbx"] });
  assert.equal(db.managers.get(1).teamId, null);
  assert.equal(db.teams.size, 0);
});

test("the superadmin can be neither added nor removed", async (t) => {
  const before = process.env.ADMIN_TELEGRAM_ID;
  t.after(() => { if (before === undefined) delete process.env.ADMIN_TELEGRAM_ID; else process.env.ADMIN_TELEGRAM_ID = before; });
  process.env.ADMIN_TELEGRAM_ID = "1";
  const db = database();
  assert.equal(await addAdmin("1", actor, db), "superadmin");
  assert.equal(await removeAdmin("1", actor, db), "superadmin");
  assert.equal(await removeAdmin("55555", actor, db), "missing");
  assert.equal(await addAdmin("55555", actor, db), "added");
  assert.equal(db.admins.get("55555").addedBy, "777");
  assert.equal(await removeAdmin("55555", actor, db), "removed");
  assert.deepEqual(db.lines(), [["admin_added", "ID 55555", null, null], ["admin_removed", "ID 55555", null, null]]);
});

test("switching Phoenix logs the cap it lifts on the way, and a repeat logs nothing", async () => {
  const db = database();
  await switchPhoenix(false, actor, db);
  await switchPhoenix(true, actor, db);
  await switchPhoenix(true, actor, db);
  await setPhoenixLimit(30, actor, db);
  await setPhoenixLimit(30, actor, db);
  assert.deepEqual(db.lines().map(([action, , before, after]) => [action, before, after]), [
    ["phoenix", "on", "off"], ["phoenix", "off", "on"], ["phoenix_limit", "50", "off"], ["phoenix_limit", "off", "30"],
  ]);
});

test("the log names the known accounts, newest first", async () => {
  const db = database();
  await recordChange(actor, { action: "code", target: "Aziz" }, db);
  await recordChange({ telegramUserId: "8", source: "bot" }, { action: "code", target: "Lola" }, db);
  const { changes, hasMore } = await loadChanges(1, db);
  assert.deepEqual([changes.length, changes[0].by, changes[0].source, hasMore], [1, "ID 8", "bot", true]);
  assert.equal((await loadChanges(5, db)).changes[1].by, "Dilnoza");
});

test("a log that cannot be written does not undo the change", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const db = database();
  db.adminChange.create = async () => { throw new Error("no table"); };
  assert.equal(await changePerson(1, { role: "ROP" }, actor, db), true);
  assert.equal(db.managers.get(1).role, "ROP");
  assert.equal(errors.mock.callCount(), 1);
});

test("there may be several chief administrators, and only from the settings", () => {
  const { ownerIds } = require("../dist/config/owners");
  assert.deepEqual(ownerIds({}), []);
  assert.deepEqual(ownerIds({ ADMIN_TELEGRAM_ID: " 111 " }), ["111"]);
  assert.deepEqual(ownerIds({ ADMIN_TELEGRAM_ID: "111", SUPERADMIN_TELEGRAM_IDS: "222, 333,111,@name,, " }), ["111", "222", "333"]);
  const { isSuperadmin } = require("../dist/services/administration");
  const before = process.env.SUPERADMIN_TELEGRAM_IDS;
  process.env.SUPERADMIN_TELEGRAM_IDS = "222";
  try {
    assert.deepEqual([isSuperadmin("222"), isSuperadmin("22"), isSuperadmin("")], [true, false, false]);
  } finally {
    if (before === undefined) delete process.env.SUPERADMIN_TELEGRAM_IDS; else process.env.SUPERADMIN_TELEGRAM_IDS = before;
  }
});
