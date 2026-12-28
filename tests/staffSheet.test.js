const test = require("node:test");
const assert = require("node:assert/strict");

const { fetchStaff, sendArrival, sheetTime, staffSheetConfig, StaffSheetError } = require("../dist/services/staffSheet");
const { deliverArrivals, loadDeliveries } = require("../dist/services/staffArrivals");
const { applyTeams, linkStaff, loadStaff, matchByName, nameWords, syncStaff } = require("../dist/services/staffDirectory");
const { summarizeError } = require("../dist/services/errorSummary");

const CONFIG = { url: "https://sheet.example/exec", key: "secret" };
const actor = { telegramUserId: "777", source: "app" };
const NOW = new Date("2026-12-28T05:05:00Z");
const minutesAgo = (minutes) => new Date(NOW.getTime() - minutes * 60_000);

const defined = (data) => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
const meets = (value, wanted) => {
  if (wanted === null || typeof wanted !== "object") return value === wanted;
  return Object.entries(wanted).every(([rule, arg]) => ({
    not: () => value !== arg, in: () => arg.includes(value), notIn: () => !arg.includes(value), gte: () => value >= arg,
  })[rule]());
};
const fits = (row, where = {}) => Object.entries(where).every(([key, wanted]) => meets(row[key], wanted));

function table(rows, join = (row) => ({ ...row }), nextId = () => 100 + rows.length) {
  const pick = (where) => rows.filter((row) => fits(row, where));
  return {
    rows,
    findUnique: async ({ where }) => (pick(where)[0] ? join(pick(where)[0]) : null),
    findFirst: async ({ where }) => (pick(where)[0] ? join(pick(where)[0]) : null),
    findMany: async ({ where } = {}) => pick(where).map(join),
    create: async ({ data }) => { const row = { id: nextId(), role: "MANAGER", isActive: true, ...data }; rows.push(row); return row; },
    update: async ({ where, data }) => Object.assign(pick(where)[0], defined(data)),
    updateMany: async ({ where, data }) => { const found = pick(where); for (const row of found) Object.assign(row, data); return { count: found.length }; },
    upsert: async ({ where, create, update }) => {
      const [row] = pick(where);
      if (row) return Object.assign(row, update);
      rows.push({ active: true, managerId: null, linkedByHand: false, ...create });
    },
  };
}

function database({ managers = [], teams = [], staff = [], checkIns = [] }) {
  const log = [];
  const db = {
    team: table(teams),
    adminChange: { create: async ({ data }) => log.push(data) },
    telegramLink: table([]),
    lines: () => log.map(({ action, target, before, after }) => [action, target, before, after]),
    $transaction: (steps) => Promise.all(steps),
  };
  db.manager = table(managers, (row) => ({ ...row, team: teams.find((team) => team.id === row.teamId) ?? null }));
  db.staffMember = table(staff, (row) => ({ ...row, manager: managers.find((manager) => manager.id === row.managerId) ?? null }));
  db.attendanceCheckIn = table(checkIns, (row) => ({ ...row, manager: { staffMember: staff.find((person) => person.managerId === row.managerId) ?? null } }));
  return db;
}

const manager = (id, name, over = {}) => ({ id, name, role: "MANAGER", teamId: null, isActive: true, fixedMonthlyRate: null, excludeFromReports: false, ...over });
const person = (id, name, over = {}) => ({ id, name, phone: `99890000000${id}`, role: "Menejer", team: null, active: true, managerId: null, linkedByHand: false, syncedAt: NOW, ...over });
const arrival = (id, managerId, over = {}) => ({ id, managerId, arrivedAt: minutesAgo(5), sheetStatus: "pending", sheetError: null, sheetAttempts: 0, sheetTriedAt: null, ...over });

// ---------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------

test("the integration is off until both variables are set", () => {
  assert.equal(staffSheetConfig({}), null);
  assert.equal(staffSheetConfig({ DAVOMAT_API_URL: CONFIG.url }), null);
  assert.equal(staffSheetConfig({ DAVOMAT_API_URL: "http://sheet.example", DAVOMAT_API_KEY: "k" }), null);
  assert.deepEqual(staffSheetConfig({ DAVOMAT_API_URL: ` ${CONFIG.url} `, DAVOMAT_API_KEY: " secret " }), CONFIG);
});

test("an arrival goes out as the API asks: phone, Tashkent time, key in the query", async () => {
  assert.equal(sheetTime(new Date("2026-12-27T20:05:07.400Z")), "2026-12-28T01:05:07+05:00");
  const sent = [];
  await sendArrival(CONFIG, { phone: "998901234567", at: NOW }, async (request) => { sent.push(request); return { data: { ok: true, data: {} } }; });
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].params, sent[0].data], [
    "POST", CONFIG.url, { api: "keldi", key: "secret" }, { phone: "998901234567", time: "2026-12-28T10:05:00+05:00" },
  ]);
  const refuse = (data) => sendArrival(CONFIG, { phone: "1", at: NOW }, async () => ({ data }));
  await assert.rejects(refuse({ ok: false, code: "BAD_PHONE", error: "x" }), (error) => error instanceof StaffSheetError && error.code === "BAD_PHONE");
  await assert.rejects(refuse("<html>Google error</html>"), { code: "BAD_RESPONSE" });
});

test("the list survives numbers and empty cells; an empty list is an error", async () => {
  const fetch = (data) => fetchStaff(CONFIG, async () => ({ data: { ok: true, data } }));
  assert.deepEqual(await fetch([
    { id: 28, name: " Ibrohimova Iroda ", phone: 998948383308, role: "Menejer", team: "Otabek ROP", shift: { start: "10:00" }, dayOff: [3] },
    { id: "29", name: "Lola", phone: "", team: "" }, { id: "", name: "No id" },
  ]), [
    { id: "28", name: "Ibrohimova Iroda", phone: "998948383308", role: "Menejer", team: "Otabek ROP" },
    { id: "29", name: "Lola", phone: null, role: null, team: null },
  ]);
  await assert.rejects(fetch([]), { code: "EMPTY_LIST" });
  await assert.rejects(fetch({ rows: [] }), { code: "BAD_RESPONSE" });
});

test("the key never reaches the log", () => {
  const error = Object.assign(new Error("timeout"), { config: { method: "post", url: CONFIG.url, params: { key: "secret" } } });
  assert.ok(!JSON.stringify(summarizeError(error)).includes("secret"));
});

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

test("arrivals are delivered once; unlinked and old ones are not sent", async () => {
  const db = database({
    staff: [person("1", "A", { managerId: 1 }), person("2", "B", { managerId: 2, phone: null }), person("4", "D", { managerId: 4 }), person("5", "E", { managerId: 5 })],
    checkIns: [arrival(1, 1), arrival(2, 2), arrival(3, 3), arrival(4, 4, { arrivedAt: minutesAgo(25 * 60) }), arrival(5, 5, { sheetStatus: null })],
  });
  const sent = [];
  const options = { now: NOW, config: CONFIG, db, send: async (_config, { phone, at }) => { sent.push([phone, at]); } };
  assert.equal(await deliverArrivals({ ...options, config: null }), 0);
  const both = await Promise.all([deliverArrivals(options), deliverArrivals(options)]);
  assert.deepEqual(both.sort(), [0, 1], "the timer and a fresh arrival do not send it twice");
  assert.deepEqual(sent, [["998900000001", minutesAgo(5)]]);
  assert.deepEqual(await loadDeliveries(NOW, db), {
    sent: 1,
    waiting: [2, 3].map((managerId) => ({ managerId, arrivedAt: minutesAgo(5).toISOString(), reason: "NOT_LINKED" })),
  });
});

test("a refusal is tried again later, a repeated arrival counts as delivered, a wrong key stops the round", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const staff = [1, 2, 3, 4, 5].map((id) => person(String(id), "x", { managerId: id }));
  const checkIns = [1, 2, 3, 4].map((id) => arrival(id, id));
  const db = database({ staff, checkIns });
  const answers = { 998900000001: "NOT_FOUND", 998900000002: "ALREADY_MARKED", 998900000003: "TOO_OLD" };
  let calls = 0;
  const send = async (_config, { phone }) => {
    calls += 1;
    if (answers[phone]) throw new StaffSheetError(answers[phone]);
    throw Object.assign(new Error("timeout"), { code: "ECONNABORTED" });
  };
  const run = (now, over) => deliverArrivals({ now, config: CONFIG, db, send, ...over });
  assert.equal(await run(NOW), 1);
  assert.deepEqual(checkIns.map((row) => [row.sheetStatus, row.sheetError]), [["pending", "NOT_FOUND"], ["sent", null], ["failed", "TOO_OLD"], ["pending", "UNAVAILABLE"]]);
  await run(new Date(NOW.getTime() + 60_000));
  assert.equal(calls, 4, "too early for another try");
  await run(new Date(NOW.getTime() + 60_000), { retryNow: true });
  assert.equal(calls, 6);

  const locked = [1, 2, 3, 4, 5].map((id) => arrival(id, id));
  let asked = 0;
  await deliverArrivals({ now: NOW, config: CONFIG, db: database({ staff, checkIns: locked }), send: async () => { asked += 1; throw new StaffSheetError("UNAUTHORIZED"); } });
  assert.equal(asked, 3);
  assert.ok(locked.every((row) => row.sheetStatus === "pending"), "they go out once the key is right");
});

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

test("a name is the same in any order, alphabet and spelling of the phone system", () => {
  assert.deepEqual(nameWords("Ирода Иброҳимова 104 pbx").sort(), nameWords("Ibrohimova Iroda").sort());
  assert.deepEqual(nameWords("Xolmatov Jo‘rabek O'tkir o‘g‘li"), ["holmatov", "jorabek", "otkir"]);
});

test("only an unambiguous full name is certain; a lone first name is a guess", () => {
  const matches = matchByName(
    [{ id: "a", name: "Ibrohimova Iroda" }, { id: "b", name: "Karimov Aziz Ali o'g'li" }, { id: "c", name: "Sobirova Muslima" }, { id: "d", name: "Rasulov Jasur" }, { id: "e", name: "Tosheva Lola" }, { id: "f", name: "Aliyeva Lola" }],
    [{ id: 1, name: "Iroda Ibrohimova" }, { id: 2, name: "Aziz Karimov 102" }, { id: 3, name: "Муслима 101 pbx" }, { id: 4, name: "Jasur Rasulov" }, { id: 5, name: "Jasur Rasulov 110" }, { id: 6, name: "Lola" }],
  );
  assert.deepEqual([...matches], [["a", { managerId: 1, sure: true }], ["b", { managerId: 2, sure: true }], ["c", { managerId: 3, sure: false }]]);
});

test("the sync links by name, keeps what the owner chose and frees those who left", async () => {
  const db = database({
    managers: [manager(1, "Iroda Ibrohimova"), manager(2, "Lola Tosheva"), manager(3, "Aziz Karimov")],
    staff: [person("2", "Tosheva Lola", { linkedByHand: true }), person("9", "Karimov Aziz", { managerId: 3, linkedByHand: true })],
  });
  const fetch = async () => [{ id: "1", name: "Ibrohimova Iroda" }, { id: "2", name: "Tosheva Lola" }, { id: "10", name: "Karimov Aziz" }].map((row) => ({ ...row, phone: "1", role: null, team: null }));
  assert.deepEqual(await syncStaff(CONFIG, { db, fetch, now: NOW }), { people: 3, linked: 2 });
  assert.deepEqual(Object.fromEntries(db.staffMember.rows.map((row) => [row.id, [row.managerId, row.active]])), { 1: [1, true], 2: [null, true], 9: [null, false], 10: [3, true] });
});

test("linking by hand moves a manager from one row to another, or changes nothing", async () => {
  const db = database({ managers: [manager(1, "Aziz")], staff: [person("1", "Karimov", { managerId: 1 }), person("2", "Aziz K")] });
  assert.equal(await linkStaff([{ staffId: "2", managerId: 9 }], actor, db), false);
  assert.equal(await linkStaff([{ staffId: "7", managerId: 1 }], actor, db), false);
  assert.equal(db.staffMember.rows[0].managerId, 1);
  assert.equal(await linkStaff([{ staffId: "2", managerId: 1 }], actor, db), true);
  assert.deepEqual(db.staffMember.rows.map((row) => row.managerId), [null, 1]);
  assert.deepEqual(db.lines(), [["sheet_link", "Aziz K", null, "Aziz"]]);
});

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

function company() {
  return database({
    managers: [
      manager(1, "Otabek Zokirov", { role: "TEAMLEAD", teamId: 1 }), manager(2, "Nilufar Karimova"), manager(3, "Aziz"), manager(4, "Lola", { teamId: 1 }),
      manager(5, "Bosh ROP", { role: "ROP" }), manager(6, "Jadvalda yo'q", { teamId: 1 }),
    ],
    teams: [{ id: 1, name: "Otabek Zokirov jamoasi", teamLeadId: 1 }, { id: 2, name: "Eski jamoa", teamLeadId: null }],
    staff: [
      person("3", "Aziz", { managerId: 3, team: "Otabek ROP" }), person("4", "Lola", { managerId: 4, team: "Nilufar ROP" }), person("5", "Bosh", { managerId: 5, team: "Otabek ROP", role: "ROP" }),
      person("2", "Nilufar", { managerId: 2, team: "Nilufar ROP", role: "ROP" }), person("8", "Unlinked", { team: "Otabek ROP" }),
    ],
  });
}

test("the preview finds the lead by the role column or by the team's name", async () => {
  const { teams, syncedAt } = await loadStaff(company());
  assert.deepEqual(teams, [{ name: "Nilufar ROP", leadId: 2, teamId: null }, { name: "Otabek ROP", leadId: 1, teamId: 1 }]);
  assert.equal(syncedAt, NOW.toISOString());
});

test("teams follow the spreadsheet; ROPs, leads and people it does not know stay", async () => {
  const db = company();
  const { teams } = await loadStaff(db);
  const input = teams.map(({ name, leadId }) => ({ name, leadId }));
  assert.equal(await applyTeams([{ name: "Unknown", leadId: null }], actor, db), null);
  assert.equal(await applyTeams([{ name: "Otabek ROP", leadId: 5 }], actor, db), null);
  assert.deepEqual(db.lines(), []);

  assert.deepEqual(await applyTeams(input, actor, db), { teams: 2, moved: 2, changedRoles: [2] });
  const opened = db.team.rows.find((team) => team.name === "Nilufar ROP");
  assert.deepEqual(db.team.rows.map((team) => [team.name, team.teamLeadId]), [["Otabek ROP", 1], ["Eski jamoa", null], ["Nilufar ROP", 2]]);
  assert.deepEqual(db.manager.rows.map((row) => [row.id, row.teamId, row.role]), [
    [1, 1, "TEAMLEAD"], [2, opened.id, "TEAMLEAD"], [3, 1, "MANAGER"], [4, opened.id, "MANAGER"], [5, null, "ROP"], [6, 1, "MANAGER"],
  ]);
  const before = db.lines().length;
  assert.deepEqual(await applyTeams(input, actor, db), { teams: 2, moved: 0, changedRoles: [] });
  assert.equal(db.lines().length, before, "a second run changes nothing");
});
