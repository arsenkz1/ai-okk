const test = require("node:test");
const assert = require("node:assert/strict");

const { changePlan, createPerson, deletePerson, editPerson, saveTeam } = require("../dist/services/administration");
const { deleteCall, editCall } = require("../dist/services/callEditing");
const { applyPbxMapping } = require("../dist/services/managerSync");
const { prisma } = require("../dist/config/database");

const actor = { telegramUserId: "777", source: "app" };
const defined = (data) => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
const fits = (row, where = {}) => Object.entries(where).every(([key, wanted]) => (
  wanted && typeof wanted === "object" ? ("not" in wanted ? row[key] !== wanted.not : wanted.in.includes(row[key])) : row[key] === wanted
));

/** A table in memory with the unique columns of the real one. */
function table(rows, unique = []) {
  const clash = (data, except) => {
    if (unique.some((key) => data[key] != null && rows.some((row) => row !== except && row[key] === data[key]))) throw Object.assign(new Error("unique"), { code: "P2002" });
  };
  const find = (where) => rows.find((row) => fits(row, where)) ?? null;
  return {
    rows,
    findUnique: async ({ where }) => { const row = find(where); return row && { ...row }; },
    findFirst: async ({ where }) => { const row = find(where); return row && { ...row }; },
    findMany: async ({ where }) => rows.filter((row) => fits(row, where)).map((row) => ({ ...row })),
    create: async ({ data }) => { clash(data); const row = { id: 100 + rows.length, isActive: true, role: "MANAGER", ...data }; rows.push(row); return row; },
    update: async ({ where, data }) => { const row = find(where); clash(data, row); return Object.assign(row, defined(data)); },
    updateMany: async ({ where, data }) => { const found = rows.filter((row) => fits(row, where)); for (const row of found) Object.assign(row, data); return { count: found.length }; },
    deleteMany: async ({ where }) => { const before = rows.length; rows.splice(0, rows.length, ...rows.filter((row) => !fits(row, where))); return { count: before - rows.length }; },
    delete: async ({ where }) => { rows.splice(rows.indexOf(find(where)), 1); },
  };
}

const NO_HISTORY = { calls: 0, salesPlans: 0, paymentEvents: 0, dailySummaries: 0, aiSessions: 0, attendanceCheckIns: 0 };
const manager = (id, name, over = {}) => ({
  id, name, amoUserId: id * 10, internalNumber: String(100 + id), isActive: true, deactivatedAt: null, role: "MANAGER", teamId: null, team: null,
  syncLocked: false, isAmoCrmRestricted: false, fixedMonthlyRate: null, excludeFromReports: false, telegramLinks: [], _count: NO_HISTORY, ...over,
});

function database(managers = [], teams = []) {
  const log = [];
  const people = table(managers, ["amoUserId", "internalNumber"]);
  const plain = people.findUnique;
  people.findUnique = async (query) => { const row = await plain(query); return row && { ...row, team: teams.find((team) => team.id === row.teamId) ?? null }; };
  return {
    manager: people,
    team: table(teams),
    telegramLink: table([]),
    adminChange: { create: async ({ data }) => log.push(data) },
    lines: () => log.map(({ action, target, before, after }) => [action, target, before, after]),
  };
}

test("a change by hand locks the person against the sync and is logged field by field", async () => {
  const db = database([manager(1, "Aziz 101 pbx"), manager(2, "Lola")]);
  assert.equal(await editPerson(1, { name: "Aziz Karimov", internalNumber: "150" }, actor, db), "saved");
  assert.deepEqual([db.manager.rows[0].name, db.manager.rows[0].internalNumber, db.manager.rows[0].syncLocked], ["Aziz Karimov", "150", true]);
  assert.deepEqual(db.lines(), [["name", "Aziz Karimov", "Aziz", "Aziz Karimov"], ["extension", "Aziz Karimov", "101", "150"], ["sync", "Aziz Karimov", "yes", "no"]]);
  assert.equal(await editPerson(1, { syncLocked: false }, actor, db), "saved");
  assert.equal(db.manager.rows[0].syncLocked, false);
  assert.equal(await editPerson(1, { amoUserId: 20 }, actor, db), "taken");
  assert.equal(await editPerson(9, { name: "x" }, actor, db), "missing");
  assert.equal(db.lines().length, 4, "a refused change is not logged");
});

test("somebody who left frees the extension and the unused code; coming back clears the date", async () => {
  const db = database([manager(1, "Aziz")]);
  db.telegramLink.rows.push({ managerId: 1, status: "issued" }, { managerId: 1, status: "used" });
  await editPerson(1, { active: false }, actor, db);
  const [person] = db.manager.rows;
  assert.deepEqual([person.isActive, person.internalNumber, person.deactivatedAt instanceof Date, person.syncLocked], [false, null, true, true]);
  assert.deepEqual(db.telegramLink.rows.map((link) => link.status), ["expired", "used"]);
  await editPerson(1, { active: true, internalNumber: "101" }, actor, db);
  assert.deepEqual([person.isActive, person.internalNumber, person.deactivatedAt], [true, "101", null]);
});

test("a person is added once and deleted only without history", async () => {
  const db = database([manager(1, "Aziz", { _count: { ...NO_HISTORY, calls: 1 } }), manager(2, "Lola", { isAmoCrmRestricted: true })], [{ id: 5, name: "A", teamLeadId: 100 }]);
  const input = { name: "Yangi", teamId: null, amoUserId: null, internalNumber: "120" };
  assert.equal(await createPerson({ ...input, teamId: 9 }, actor, db), "missing");
  assert.equal(await createPerson({ ...input, internalNumber: "101" }, actor, db), "taken");
  const id = await createPerson(input, actor, db);
  assert.equal(db.manager.rows[2].syncLocked, true);
  Object.assign(db.manager.rows[2], { _count: NO_HISTORY, id: 100 });
  assert.equal(typeof id, "number");
  assert.equal(await deletePerson(1, actor, db), "in_use");
  assert.equal(await deletePerson(2, actor, db), "in_use", "amoCRM rights are still to be given back");
  assert.equal(await deletePerson(100, actor, db), "saved");
  assert.deepEqual([db.manager.rows.length, db.team.rows[0].teamLeadId], [2, null]);
  assert.deepEqual(db.lines(), [["person_added", "Yangi", null, null], ["person_deleted", "Yangi", null, null]]);
});

test("a team is saved whole: the old lead stays as a manager, the new one leaves their other team without a lead", async () => {
  const db = database(
    [manager(1, "Aziz", { role: "TEAMLEAD", teamId: 5 }), manager(2, "Lola", { role: "TEAMLEAD", teamId: 6 }), manager(3, "Olim", { teamId: 5 }), manager(4, "Sevara"), manager(5, "Rop", { role: "ROP" })],
    [{ id: 5, name: "A", teamLeadId: 1 }, { id: 6, name: "B", teamLeadId: 2 }],
  );
  assert.deepEqual(await saveTeam({ id: 5, name: "A1", leadId: 2, memberIds: [1, 4] }, actor, db), { id: 5, changedRoles: [1] });
  assert.deepEqual(db.manager.rows.map(({ role, teamId }) => [role, teamId]), [["MANAGER", 5], ["TEAMLEAD", 5], ["MANAGER", null], ["MANAGER", 5], ["ROP", null]]);
  assert.deepEqual(db.team.rows, [{ id: 5, name: "A1", teamLeadId: 2 }, { id: 6, name: "B", teamLeadId: null }]);
  assert.deepEqual(db.lines().slice(0, 2), [["team_name", "A1", "A", "A1"], ["team_lead", "A1", "Aziz", "Lola"]]);

  const lines = db.lines().length;
  assert.deepEqual((await saveTeam({ id: 5, name: "A1", leadId: 2, memberIds: [1, 4] }, actor, db)).changedRoles, []);
  assert.equal(db.lines().length, lines, "saving the same team changes nothing");

  assert.equal(await saveTeam({ id: 5, name: "A1", leadId: 5, memberIds: [] }, actor, db), null, "a ROP is not made a team lead");
  assert.equal(await saveTeam({ id: 9, name: "A1", leadId: null, memberIds: [] }, actor, db), null);
  const created = await saveTeam({ id: null, name: "C", leadId: 3, memberIds: [] }, actor, db);
  assert.deepEqual([created.changedRoles, db.manager.rows[2].role, db.manager.rows[2].teamId], [[3], "TEAMLEAD", created.id]);
});

test("a plan is set and removed with the amounts in the log", async () => {
  const db = database([manager(1, "Aziz")]);
  let plan = null;
  db.salesPlan = {
    findUnique: async () => plan, upsert: async ({ create }) => { plan = create; },
    deleteMany: async ({ where }) => { assert.deepEqual(where, { managerId: 1, year: 2026, month: 12 }); plan = null; },
  };
  const month = { year: 2026, month: 12 };
  await changePlan({ managerId: 1, month, amountTarget: 5_000_000 }, actor, db);
  await changePlan({ managerId: 1, month, amountTarget: null }, actor, db);
  assert.equal(plan, null);
  assert.deepEqual(db.lines(), [["plan", "Aziz, 2026-12", null, "5000000"], ["plan", "Aziz, 2026-12", "5000000", null]]);
});

function callDatabase() {
  const db = database([manager(1, "Aziz"), manager(2, "Lola")]);
  const analysis = { id: 1, callId: 5, overallScore: 7, criteria: { painScore: 3, needsScore: 4 }, recommendations: { client: ["c"], manager: ["old"] }, summary: "s" };
  const call = { id: 5, managerId: 1, dealId: 50, manager: { name: "Aziz" }, startedAt: new Date("2026-12-21T20:30:00Z"), processingStatus: "processed", analysis };
  const deals = new Set([50]);
  return Object.assign(db, {
    deals, one: call,
    call: { findUnique: async ({ where }) => (where.id === 5 ? structuredClone(call) : null), update: async ({ data }) => Object.assign(call, defined(data)) },
    callAnalysis: { update: async ({ data }) => Object.assign(analysis, defined(data)), deleteMany: async () => { call.analysis = null; } },
    callTranscript: { deleteMany: async () => { call.transcript = null; } },
    deal: { findUnique: async ({ where }) => (deals.has(where.id) ? { id: where.id } : null) },
    $transaction: (steps) => Promise.all(steps),
  });
}

test("an edited call is rescored from its criteria and keeps what was not touched", async () => {
  const db = callDatabase();
  const ensureDeal = async (id) => { if (id === 60) db.deals.add(60); };
  assert.equal(await editCall(5, { criteria: { painScore: 9 }, advice: ["new"], managerId: 2, dealId: 60 }, actor, { db, ensureDeal }), "saved");
  const { analysis } = db.one;
  assert.deepEqual([analysis.overallScore, analysis.criteria, analysis.recommendations, analysis.summary], [13, { painScore: 9, needsScore: 4 }, { client: ["c"], manager: ["new"] }, "s"]);
  assert.deepEqual([db.one.managerId, db.one.dealId], [2, 60]);
  assert.equal(await editCall(5, { dealId: 70 }, actor, { db, ensureDeal }), "no_deal");
  assert.equal(await editCall(5, { managerId: 9 }, actor, { db, ensureDeal }), "missing");
  assert.equal(await editCall(6, { summary: "x" }, actor, { db, ensureDeal }), "missing");
  assert.equal(await editCall(5, { summary: "x" }, actor, { db, ensureDeal }), "saved");
  assert.deepEqual(db.lines(), [["call_edited", "Aziz, 2026-12-22 01:30", "7", "13"], ["call_edited", "Aziz, 2026-12-22 01:30", null, null]]);
});

test("a deleted call leaves a marked record, so an import does not bring it back", async () => {
  const db = callDatabase();
  assert.equal(await deleteCall(5, actor, db), true);
  assert.deepEqual([db.one.analysis, db.one.transcript, db.one.processingStatus], [null, null, "deleted"]);
  assert.equal(await deleteCall(5, actor, db), false);
  assert.equal(db.lines().length, 1);
});

test("the OnlinePBX sync passes over people kept by hand", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  const managers = table([
    manager(1, "By hand", { syncLocked: true, internalNumber: "150" }),
    manager(2, "Left by hand", { syncLocked: true, isActive: false, internalNumber: null }),
    manager(3, "Not in the PBX, by hand", { syncLocked: true }),
    manager(4, "Old name"), manager(5, "Gone"),
  ], ["amoUserId", "internalNumber"]);
  const saved = { manager: prisma.manager, telegramLink: prisma.telegramLink };
  t.after(() => Object.assign(prisma, saved));
  Object.assign(prisma, { manager: managers, telegramLink: table([]) });
  const user = (uid, amo_id, amo_name) => ({ uid, amo_id: String(amo_id), amo_name, name: "" });
  const counts = await applyPbxMapping([user("101", 10, "PBX name"), user("102", 20, "Back?"), user("150", 40, "New name"), user("106", 60, "New")]);
  assert.deepEqual(counts, { created: 1, updated: 1, deactivated: 1, reactivated: 0 });
  assert.deepEqual(managers.rows.map(({ name, internalNumber, isActive }) => [name, internalNumber, isActive]), [
    ["By hand", "150", true], ["Left by hand", null, false], ["Not in the PBX, by hand", "103", true],
    // Its extension in OnlinePBX was given to somebody else by hand.
    ["New name", null, true], ["Gone", null, false], ["New", "106", true],
  ]);
});
