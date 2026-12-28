const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

require("../dist/bot/actions");
const fakeRegistrar = { onText: () => {}, on: () => {} };
require("../dist/bot/handlers/performance").registerPerformanceHandlers(fakeRegistrar);
require("../dist/bot/handlers/adminRoles").registerAdminRoleHandlers(fakeRegistrar);
require("../dist/bot/handlers/rop").registerRopHandlers(fakeRegistrar);
require("../dist/bot/handlers/teamlead").registerTeamLeadHandlers(fakeRegistrar);

const { rolesOf } = require("../dist/bot/access");
const { mainMenuSections } = require("../dist/bot/keyboards/mainMenu");
const { verifyInitData, INIT_DATA_MAX_AGE_SECONDS } = require("../dist/miniapp/initData");
const { webAppUrl, webAppEnabledFor } = require("../dist/miniapp/config");
const { createMiniAppRouter } = require("../dist/miniapp/router");
const { periodRange, revenueFor, topWeakAreas } = require("../dist/miniapp/summary");
const { createTtlCache } = require("../dist/miniapp/ttlCache");
const registry = require("../dist/bot/actions/registry");
const { appMenuButton, syncAppMenuButton } = require("../dist/miniapp/menuButton");
const { syncCommandMenu } = require("../dist/bot/commandMenu");
const { requireAdminToken } = require("../dist/routes/adminGuard");

const TOKEN = "123456:test-token";
const NOW = new Date("2026-12-22T09:00:00Z");
const nowSeconds = Math.floor(NOW.getTime() / 1000);

/** Signs like Telegram does; written out here so the check is independent. */
function sign(fields, token = TOKEN) {
  const params = new URLSearchParams(fields);
  const text = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  params.append("hash", createHmac("sha256", secret).update(text).digest("hex"));
  return params.toString();
}
const launch = (over = {}) => ({
  auth_date: String(nowSeconds - 60),
  query_id: "AAE",
  signature: "third-party-signature",
  user: JSON.stringify({ id: 777, first_name: "O'ktam & Co" }),
  ...over,
});

const access = (isAdmin, manager) => ({ telegramUserId: "777", isAdmin, manager, roles: rolesOf(isAdmin, manager) });
const person = (role, isActive = true) => ({ id: 7, name: "Karimov Aziz", role, isActive, teamId: 1, team: { id: 1, name: "Chilonzor" } });

test("launch data signed by Telegram is accepted and names the user", () => {
  assert.deepEqual(verifyInitData(sign(launch()), TOKEN, NOW), { ok: true, telegramUserId: "777", firstName: "O'ktam & Co" });
});

test("forged, altered or malformed launch data is rejected", () => {
  const good = sign(launch());
  const cases = {
    empty: "",
    garbage: "hello",
    "other bot": sign(launch(), "999:other"),
    "another user": good.replace("777", "778"),
    "no hash": new URLSearchParams(launch()).toString(),
    "short hash": good.replace(/hash=.*/, "hash=ab"),
    "repeated key": `${good}&user=${encodeURIComponent('{"id":1}')}`,
    "no user": sign({ auth_date: String(nowSeconds) }),
    "broken user": sign(launch({ user: "{" })),
    "null user": sign(launch({ user: "null" })),
    "string id": sign(launch({ user: '{"id":"777"}' })),
    "no date": sign({ user: launch().user }),
    "future date": sign(launch({ auth_date: String(nowSeconds + 3600) })),
  };
  for (const [name, raw] of Object.entries(cases)) {
    assert.deepEqual(verifyInitData(raw, TOKEN, NOW), { ok: false, reason: "invalid" }, name);
  }
  assert.equal(verifyInitData(sign(launch(), ""), "", NOW).ok, false, "a missing bot token must not become a known key");
});

test("launch data expires after a day", () => {
  const aged = (age) => verifyInitData(sign(launch({ auth_date: String(nowSeconds - age) })), TOKEN, NOW);
  assert.equal(aged(INIT_DATA_MAX_AGE_SECONDS).ok, true);
  assert.deepEqual(aged(INIT_DATA_MAX_AGE_SECONDS + 1), { ok: false, reason: "expired" });
});

test("the address must be https and falls back to the Railway domain", () => {
  assert.equal(webAppUrl({ WEBAPP_URL: " https://a.uz/app/ " }), "https://a.uz/app/");
  assert.equal(webAppUrl({ WEBAPP_URL: "http://a.uz", RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" }), null);
  assert.equal(webAppUrl({ RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" }), "https://x.up.railway.app/app/");
  assert.equal(webAppUrl({}), null);
});

test("the rollout follows the flag and the role list", () => {
  const manager = access(false, person("MANAGER"));
  const admin = access(true, null);
  assert.equal(webAppEnabledFor(admin, {}), false);
  assert.equal(webAppEnabledFor(manager, { WEBAPP_ENABLED: "1" }), true);
  assert.equal(webAppEnabledFor(manager, { WEBAPP_ENABLED: "1", WEBAPP_ROLES: "Admin, rop" }), false);
  assert.equal(webAppEnabledFor(admin, { WEBAPP_ENABLED: "1", WEBAPP_ROLES: "Admin, rop" }), true);
  assert.equal(webAppEnabledFor(admin, { WEBAPP_ENABLED: "1", WEBAPP_ROLES: "admim" }), false, "a typo opens the app to nobody");
  assert.equal(webAppEnabledFor(access(false, person("MANAGER", false)), { WEBAPP_ENABLED: "1" }), false);
});

async function withServer(router, run) {
  const app = express();
  app.use(router);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function miniApp(resolved, env = {}, extra = {}) {
  return createMiniAppRouter(extra.bot ?? {}, {
    env: { TELEGRAM_BOT_TOKEN: TOKEN, WEBAPP_ENABLED: "1", ...env },
    now: () => NOW,
    resolveAccess: async (id) => {
      assert.equal(id, "777");
      if (resolved instanceof Error) throw resolved;
      return resolved;
    },
    ...extra,
  });
}
const get = async (base, url, authorization) => {
  const response = await fetch(base + url, { headers: authorization ? { authorization } : {} });
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
};

test("every refusal has its own code", async () => {
  const manager = access(false, person("MANAGER"));
  const good = `tma ${sign(launch())}`;
  const old = `tma ${sign(launch({ auth_date: String(nowSeconds - 2 * 86_400) }))}`;
  const cases = [
    [manager, {}, undefined, 401, "unauthorized"],
    [manager, {}, good.replace("tma", "Bearer"), 401, "unauthorized"],
    [manager, {}, good.replace("777", "778"), 401, "unauthorized"],
    [manager, {}, old, 401, "expired"],
    [manager, { WEBAPP_ENABLED: "" }, good, 403, "disabled"],
    [manager, { WEBAPP_ROLES: "admin" }, good, 403, "disabled"],
    [access(false, null), {}, good, 403, "not_linked"],
    [access(false, person("MANAGER", false)), {}, good, 403, "deactivated"],
  ];
  for (const [who, env, auth, status, error] of cases) {
    await withServer(miniApp(who, env), async (base) => {
      const answer = await get(base, "/api/app/me", auth);
      assert.deepEqual([answer.status, answer.body], [status, { error }]);
      assert.equal(answer.headers.get("cache-control"), "no-store");
    });
  }
});

test("a failure inside is reported without details; an unknown path is a JSON 404", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const good = `tma ${sign(launch())}`;
  await withServer(miniApp(new Error("db password leaked")), async (base) => {
    const answer = await get(base, "/api/app/me", good);
    assert.deepEqual([answer.status, answer.body], [500, { error: "internal" }]);
  });
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(JSON.stringify(logged.mock.calls[0].arguments).includes("hash="), false, "launch data stays out of the log");
  await withServer(miniApp(access(true, null)), async (base) => {
    assert.deepEqual((await get(base, "/api/app/nope", good)).body, { error: "not_found" });
  });
});

test("the profile shows exactly the sections the bot shows to that role", async () => {
  const people = { admin: access(true, null), rop: access(false, person("ROP")), teamlead: access(false, person("TEAMLEAD")), manager: access(false, person("MANAGER")) };
  for (const [role, who] of Object.entries(people)) {
    await withServer(miniApp(who), async (base) => {
      const { status, body } = await get(base, "/api/app/me", `tma ${sign(launch())}`);
      assert.equal(status, 200);
      assert.equal(body.role, role);
      assert.equal(body.team, role === "admin" ? null : "Chilonzor");
      assert.ok(body.name);
      assert.deepEqual(body.sections.map((s) => s.id), mainMenuSections(who).map((s) => s.id).filter((id) => id !== "help"));
      for (const section of body.sections) assert.ok(section.actions.length > 0 && section.actions.every((a) => a.id && a.label), section.id);
    });
  }
});

test("the page is re-read, hashed assets are cached, and only Telegram may frame it", async () => {
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), "miniapp-"));
  fs.mkdirSync(path.join(staticDir, "assets"));
  fs.writeFileSync(path.join(staticDir, "index.html"), "<p>app</p>");
  fs.writeFileSync(path.join(staticDir, "assets", "index-abc.js"), "1");
  try {
    await withServer(miniApp(access(true, null), {}, { staticDir }), async (base) => {
      const page = await fetch(`${base}/app/`);
      assert.equal(await page.text(), "<p>app</p>");
      assert.equal(page.headers.get("cache-control"), "no-cache");
      assert.match(page.headers.get("content-security-policy"), /frame-ancestors https:\/\/web\.telegram\.org/);
      const asset = await fetch(`${base}/app/assets/index-abc.js`);
      await asset.text();
      assert.match(asset.headers.get("cache-control"), /immutable/);
    });
  } finally {
    fs.rmSync(staticDir, { recursive: true });
  }
});

test("the build put a page where the server looks for it", () => {
  const html = fs.readFileSync(path.join(__dirname, "../dist/webapp/index.html"), "utf8");
  const assets = [...html.matchAll(/"\/app\/(assets\/[^"]+)"/g)].map((match) => match[1]);
  assert.equal(assets.length, 2);
  for (const asset of assets) assert.ok(fs.existsSync(path.join(__dirname, "../dist/webapp", asset)), asset);
});

test("the chat button opens the app, or goes back to the default without access", () => {
  const env = { WEBAPP_ENABLED: "1", WEBAPP_URL: "https://a.uz/app/" };
  const admin = access(true, null);
  assert.deepEqual(appMenuButton(admin, env), { type: "web_app", text: "Ilova", web_app: { url: "https://a.uz/app/" } });
  assert.deepEqual(appMenuButton(admin, { WEBAPP_ENABLED: "1" }), { type: "default" }, "no address");
  assert.deepEqual(appMenuButton(admin, { WEBAPP_URL: env.WEBAPP_URL }), { type: "default" }, "switched off");
  assert.deepEqual(appMenuButton(access(false, null), env), { type: "default" }, "not linked");
});

test("the button travels as JSON with the command menu and never breaks it", async (t) => {
  t.mock.method(console, "warn", () => {});
  const calls = [];
  const bot = { setMyCommands: async () => calls.push("commands"), setChatMenuButton: async (form) => calls.push(form) };
  assert.equal(await syncCommandMenu(bot, 777, access(true, null)), true);
  assert.deepEqual(calls, [{ chat_id: 777, menu_button: '{"type":"default"}' }, "commands"]);

  const broken = { ...bot, setChatMenuButton: async () => { throw new Error("blocked"); } };
  assert.equal(await syncAppMenuButton(broken, 777, access(true, null)), false);
  assert.equal(await syncCommandMenu(broken, 777, access(true, null)), true);
});

test("/admin needs the token and is shut while none is configured", async () => {
  const status = async (env, authorization) => {
    let result;
    const router = express.Router();
    router.use("/admin", requireAdminToken(env), (_req, res) => res.json({ ok: true }));
    await withServer(router, async (base) => { result = (await get(base, "/admin/sync-managers", authorization)).status; });
    return result;
  };
  assert.equal(await status({}, undefined), 404);
  assert.equal(await status({}, "Bearer undefined"), 404);
  assert.equal(await status({ ADMIN_API_TOKEN: "s3cret" }, undefined), 404);
  assert.equal(await status({ ADMIN_API_TOKEN: "s3cret" }, "Bearer wrong"), 404);
  assert.equal(await status({ ADMIN_API_TOKEN: "s3cret" }, "Bearer s3cret"), 200);
});

test("periods follow the Almaty calendar", () => {
  const iso = (period, at) => periodRange(period, new Date(at)).from.toISOString();
  // 20:30 UTC on the 31st is already the 1st in Almaty.
  assert.equal(iso("day", "2026-12-31T20:30:00Z"), "2026-12-31T19:00:00.000Z");
  assert.equal(iso("day", "2026-12-31T18:59:00Z"), "2026-12-30T19:00:00.000Z");
  assert.equal(iso("week", "2026-12-22T09:00:00Z"), "2026-12-15T19:00:00.000Z");
  assert.equal(iso("month", "2026-12-22T09:00:00Z"), "2026-11-30T19:00:00.000Z");
});

test("revenue is the company total, or the sum of the scope's own deals", () => {
  const totals = (wonCount, wonAmount) => ({ wonCount, wonAmount, partialCount: 1, partialAmount: 10, withoutBudget: 0 });
  const fact = { ...totals(9, 900), stagesSynced: true, byResponsible: new Map([[1, totals(2, 200)], [2, totals(3, 300)]]) };
  assert.deepEqual(revenueFor("company", [], fact), { wonCount: 9, wonAmount: 900, partialCount: 1, partialAmount: 10 });
  assert.deepEqual(revenueFor("team", [1, 2, 5], fact), { wonCount: 5, wonAmount: 500, partialCount: 2, partialAmount: 20 });
  assert.deepEqual(revenueFor("own", [5], fact), { wonCount: 0, wonAmount: 0, partialCount: 0, partialAmount: 0 });
});

test("weak areas are the three most frequent low criteria", () => {
  const low = (...keys) => Object.fromEntries(keys.map((key) => [key, 3]));
  const areas = topWeakAreas([low("painScore", "closingScore"), low("painScore", "needsScore", "urgencyScore"), low("painScore", "closingScore"), null, { painScore: 9 }]);
  assert.deepEqual(areas.slice(0, 2), [{ label: "Og'riqlarni topish", calls: 3 }, { label: "Yopish urinishi", calls: 2 }]);
  assert.equal(areas.length, 3);
});

test("a cached read is shared, expires, and a failure is not remembered", async () => {
  let time = 0;
  let loads = 0;
  const cache = createTtlCache(100, () => time);
  const load = async () => ++loads;
  assert.deepEqual(await Promise.all([cache("a", load), cache("a", load)]), [1, 1]);
  time = 100;
  assert.equal(await cache("a", load), 2);
  await assert.rejects(cache("b", async () => { throw new Error("down"); }));
  assert.equal(await cache("b", load), 3);
});

test("numbers are served per period; an amoCRM outage has its own code", async (t) => {
  t.mock.method(console, "error", () => {});
  const manager = access(false, person("MANAGER"));
  const asked = [];
  const extra = {
    loadSummary: async (who, period) => { asked.push([who, period]); return { scope: "own" }; },
    loadRevenue: async () => { throw new Error("401 Bearer secret"); },
  };
  const good = `tma ${sign(launch())}`;
  await withServer(miniApp(manager, {}, extra), async (base) => {
    assert.deepEqual((await get(base, "/api/app/summary?period=week", good)).body, { scope: "own" });
    assert.deepEqual(asked, [[manager, "week"]]);
    for (const query of ["", "?period=year", "?period=day&period=week"]) assert.equal((await get(base, `/api/app/summary${query}`, good)).status, 404, query);
    const revenue = await get(base, "/api/app/revenue?period=day", good);
    assert.deepEqual([revenue.status, revenue.body], [503, { error: "amo_unavailable" }]);
    assert.equal((await get(base, "/api/app/summary?period=day")).status, 401);
  });
});

test("an action from the app runs in the user's chat; a foreign or dangerous one does not run at once", async () => {
  const runs = [];
  registry.defineAction({
    id: "test_app_action", section: "reports", roles: ["manager"], label: "t-app",
    async run(ctx) { runs.push([ctx.chatId, ctx.userId, ctx.message.from.id, ctx.message.chat.id, ctx.args]); },
  });
  registry.defineAction({
    id: "test_app_danger", section: "reports", roles: ["manager"], label: "t-danger", dangerous: true,
    async run() { runs.push("danger"); },
  });
  const sent = [];
  const bot = { sendMessage: async (chatId, text, options) => { sent.push([chatId, text, options]); } };
  const post = (base, body, auth = `tma ${sign(launch())}`) => fetch(`${base}/api/app/actions`, {
    method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body),
  }).then((response) => response.status);

  await withServer(miniApp(access(false, person("MANAGER")), {}, { bot }), async (base) => {
    assert.equal(await post(base, { id: "test_app_action" }), 202);
    assert.equal(await post(base, { id: "test_app_danger" }), 202);
    assert.equal(await post(base, { id: "inactivity_off" }), 404, "an administrator's action");
    assert.equal(await post(base, { id: "test_app_action", arg: "x" }), 404, "an argument nobody offered");
    assert.equal(await post(base, {}), 404);
    assert.equal(await post(base, { id: "test_app_action" }, "tma forged"), 401);
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(runs, [[777, 777, 777, 777, []]]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 777);
  assert.equal(sent[0][2].reply_markup.inline_keyboard[0][0].callback_data, "m:test_app_danger:yes");
});

const { parseCallQuery, reviewCriteria } = require("../dist/miniapp/calls");
const signedIn = () => `tma ${sign(launch())}`;
const post = async (base, url, body) => {
  const response = await fetch(base + url, {
    method: "POST", headers: { authorization: signedIn(), "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

test("the call list takes only sane filters", () => {
  assert.deepEqual(parseCallQuery({}, "day"), { period: "day", managerId: null, worstFirst: false, limit: 30 });
  assert.deepEqual(parseCallQuery({ managerId: "7", sort: "score", limit: "60" }, "week"), { period: "week", managerId: 7, worstFirst: true, limit: 60 });
  assert.equal(parseCallQuery({ limit: "99999" }, "day").limit, 300);
  assert.equal(parseCallQuery({ limit: "0" }, "day").limit, 1);
  assert.equal(parseCallQuery({ managerId: "7 or 1", limit: ["5"] }, "day").managerId, null);
});

test("a review lists the scored criteria and marks the low ones", () => {
  const { CRITERIA_LABELS } = require("../dist/bot/reportText");
  const [first, second] = Object.keys(CRITERIA_LABELS);
  assert.deepEqual(reviewCriteria({ [second]: 3, [first]: 9, unknown: 1 }), [
    { key: first, label: CRITERIA_LABELS[first], score: 9, low: false },
    { key: second, label: CRITERIA_LABELS[second], score: 3, low: true },
  ]);
  assert.deepEqual(reviewCriteria(null), []);
});

test("calls are served in the caller's scope; a foreign or malformed id is a plain 404", async () => {
  const asked = [];
  const router = miniApp(access(false, person("MANAGER")), {}, {
    loadCalls: async (who, query) => { asked.push([who.manager.id, query.limit]); return { calls: [] }; },
    loadCallReview: async (who, id) => (id === 5 ? { id } : null),
  });
  await withServer(router, async (base) => {
    assert.equal((await get(base, "/api/app/calls?period=week&limit=60", signedIn())).status, 200);
    assert.deepEqual(asked, [[7, 60]]);
    assert.equal((await get(base, "/api/app/calls?period=year", signedIn())).status, 404);
    assert.deepEqual((await get(base, "/api/app/calls/5", signedIn())).body, { id: 5 });
    for (const id of ["6", "abc", "5.0"]) assert.equal((await get(base, `/api/app/calls/${id}`, signedIn())).status, 404, id);
  });
});

test("pay figures are only ever the caller's own; everyone else gets a plain calculator", async (t) => {
  t.mock.method(console, "error", () => {});
  const asked = [];
  const extra = {
    getRate: async (id) => id * 1_000_000,
    loadPayWeeks: async (id, month, now, store) => { asked.push([id, month, store !== null]); return [{ from: "2026-12-22", to: "2026-12-31", plan: 1, days: 1 }]; },
    loadPaySales: async (manager, month) => { if (month === "previous") throw new Error("amoCRM is down"); return [manager.id]; },
  };
  const read = async (who, url, env = {}) => {
    let answer;
    await withServer(miniApp(who, env, extra), async (base) => { answer = await get(base, `/api/app${url}`, signedIn()); });
    return answer;
  };
  const manager = access(false, person("MANAGER"));
  assert.deepEqual((await read(manager, "/salary?month=current")).body, { rate: 7_000_000, weeks: [{ from: "2026-12-22", to: "2026-12-31", plan: 1, days: 1 }] });
  await read(manager, "/salary?month=previous", { ATTENDANCE_ENABLED: "1" });
  assert.deepEqual(asked, [[7, "current", false], [7, "previous", true]], "days are counted only while attendance is on");
  assert.deepEqual((await read(manager, "/salary/sales?month=current")).body, [7]);
  const down = await read(manager, "/salary/sales?month=previous");
  assert.deepEqual([down.status, down.body.error ?? down.body.code], [503, "amo_unavailable"]);
  for (const who of [access(true, null), access(false, person("ROP"))]) {
    assert.deepEqual((await read(who, "/salary?month=current")).body, { rate: null, weeks: [] });
    assert.equal((await read(who, "/salary/sales?month=current")).body, null);
  }
  assert.equal((await read(manager, "/salary?month=2026-01")).status, 404);
  assert.equal(asked.length, 2);
});

const attendanceCalls = [];
const attendanceStore = {
  MAX_GRACE_MINUTES: 120,
  loadDays: async (ids, dates) => [{ managerId: ids[0], date: dates[0], status: "on_time" }, { managerId: ids[0], date: dates[1], status: "unscheduled" }],
  loadPeople: async () => [{ id: 7, name: "Aziz" }],
  listOffices: async () => [{ id: 1, name: "Bosh ofis" }],
  updateOffice: async (data) => { attendanceCalls.push(["updateOffice", data]); return true; },
  loadSettings: async () => ({ graceMinutes: 10, liveOnly: false }),
  checkIn: async (input) => {
    attendanceCalls.push(["checkIn", input.managerId, input.source]);
    return { kind: "too_far", distance: 900, office: { name: "Bosh ofis", latitude: 41.3, longitude: 69.2 } };
  },
  ...Object.fromEntries(["saveSchedule", "markDay", "addOffice", "removeOffice", "saveSettings"].map((name) => [name, async (data) => { attendanceCalls.push([name, data]); }])),
};
const ON = { ATTENDANCE_ENABLED: "1" };
const SHIFT = { start: 540, end: 1080 };

test("a manager sees and marks only their own days", async (t) => {
  t.mock.method(console, "log", () => {});
  attendanceCalls.length = 0;
  await withServer(miniApp(access(false, person("MANAGER")), ON, { attendanceStore }), async (base) => {
    assert.equal((await get(base, "/api/app/attendance/me?month=2026-12", signedIn())).body.days[0].managerId, 7);
    assert.equal((await get(base, "/api/app/attendance/me?month=2026-13", signedIn())).status, 400);
    assert.equal((await get(base, "/api/app/attendance/today", signedIn())).body.date, "2026-12-22");
    const checked = await post(base, "/api/app/attendance/check-in", { latitude: 41, longitude: 69, managerId: 8 });
    assert.deepEqual(checked.body, { kind: "too_far", office: "Bosh ofis", distance: 900 }, "no office coordinates");
    assert.deepEqual(attendanceCalls, [["checkIn", 7, "app"]]);
    assert.equal((await post(base, "/api/app/attendance/check-in", { latitude: 91, longitude: 69 })).status, 400);
    assert.equal((await get(base, "/api/app/attendance/month?month=2026-12", signedIn())).status, 403);
    assert.equal((await post(base, "/api/app/attendance/day", { managerId: 7, date: "2026-12-22", mark: "came", minute: 540 })).status, 403);
    assert.equal((await post(base, "/api/app/attendance/settings", { graceMinutes: 120, liveOnly: false })).status, 403);
  });
  assert.equal(attendanceCalls.length, 1, "a refused request changes nothing");
});

test("an administrator manages everybody's attendance, and broken input is refused", async (t) => {
  t.mock.method(console, "log", () => {});
  attendanceCalls.length = 0;
  const logged = [];
  const recordChange = async (actor, change) => { assert.deepEqual(actor, { telegramUserId: "777", source: "app" }); logged.push(change); };
  const week = [SHIFT, SHIFT, SHIFT, SHIFT, SHIFT, null, null];
  await withServer(miniApp(access(true, null), ON, { attendanceStore, recordChange }), async (base) => {
    const month = (await get(base, "/api/app/attendance/month?month=2026-12", signedIn())).body;
    assert.deepEqual([month.today, month.days.map((day) => day.status)], ["2026-12-22", ["on_time"]]);
    assert.equal((await get(base, "/api/app/attendance/me?month=2026-12", signedIn())).status, 403);
    const good = [
      ["schedule", { managerIds: [7, 8], effectiveFrom: "2026-12-23", days: week }],
      ["day", { managerId: 7, date: "2026-12-22", mark: "came", minute: 540 }],
      ["day", { managerId: 7, date: "2026-12-22", mark: "off" }],
      ["offices", { name: " Bosh ofis ", latitude: 41.3, longitude: 69.2, radiusMeters: 200 }],
      ["offices/update", { id: 1, name: "Bosh ofis", latitude: 41.3, longitude: 69.2, radiusMeters: 300 }],
      ["offices/remove", { id: 1 }],
      ["settings", { graceMinutes: 15, liveOnly: true }],
    ];
    for (const [path, body] of good) assert.deepEqual((await post(base, `/api/app/attendance/${path}`, body)).body, { ok: true }, path);
    assert.deepEqual(attendanceCalls.map(([name]) => name), ["saveSchedule", "markDay", "markDay", "addOffice", "updateOffice", "removeOffice", "saveSettings"]);
    assert.deepEqual(logged, [
      { action: "schedule", target: "Aziz", after: "2026-12-23" }, { action: "office_added", target: "Bosh ofis" }, { action: "office_changed", target: "Bosh ofis" },
      { action: "office_removed", target: "Bosh ofis" }, { action: "attendance_rules", target: "Davomat", before: "10", after: "15+live" },
    ]);
    assert.equal((await post(base, "/api/app/attendance/offices/remove", { id: 2 })).status, 404);
    assert.equal(attendanceCalls[0][1].setBy, "777");
    assert.deepEqual(attendanceCalls[1][1], { managerId: 7, date: "2026-12-22", mark: "came", minute: 540, setBy: "777" });
    assert.equal(attendanceCalls[3][1].name, "Bosh ofis");
    const bad = [
      ["schedule", { managerIds: [], effectiveFrom: "2026-12-23", days: week }],
      ["schedule", { managerIds: [7], effectiveFrom: "2026-02-30", days: week }],
      ["schedule", { managerIds: [7], effectiveFrom: "2026-12-23", days: week.slice(1) }],
      ["schedule", { managerIds: [7], effectiveFrom: "2026-12-23", days: [{ start: 600, end: 540 }, ...week.slice(1)] }],
      ["day", { managerId: 7, date: "2026-12-22", mark: "came" }],
      ["day", { managerId: 7, date: "2026-12-22", mark: "late" }],
      ["offices", { name: "", latitude: 41, longitude: 69, radiusMeters: 200 }],
      ["offices", { name: "A", latitude: 41, longitude: 69, radiusMeters: 10 }],
      ["settings", { graceMinutes: 121, liveOnly: true }],
    ];
    for (const [path, body] of bad) assert.equal((await post(base, `/api/app/attendance/${path}`, body)).status, 400, JSON.stringify(body));
  });
  assert.equal(attendanceCalls.length, 7);
});

test("with attendance off its addresses do not exist and no screen leads to them", async () => {
  await withServer(miniApp(access(true, null), {}, { attendanceStore }), async (base) => {
    assert.equal((await get(base, "/api/app/attendance/month?month=2026-12", signedIn())).status, 404);
    assert.deepEqual((await get(base, "/api/app/me", signedIn())).body.screens, ["calls", "coach", "rating", "plans", "salary", "people", "phoenix"]);
  });
});

test("each role is offered its own screens", (t) => {
  const { buildProfile } = require("../dist/miniapp/profile");
  require("../dist/bot/handlers/attendance");
  t.after(() => { delete process.env.ATTENDANCE_ENABLED; });
  process.env.ATTENDANCE_ENABLED = "1";
  assert.deepEqual(buildProfile(access(false, person("MANAGER")), "").screens, ["calls", "coach", "attendance", "salary"]);
  assert.ok(buildProfile(access(true, null), "").screens.includes("team_attendance"));
  assert.ok(buildProfile(access(false, person("ROP")), "").screens.includes("team_attendance"));
  assert.equal(buildProfile(access(false, person("TEAMLEAD")), "").screens.includes("team_attendance"), false);
});

const { averageCriteria, buildRating } = require("../dist/miniapp/team");
const { previousMonth } = require("../dist/miniapp/plans");
const { planMonthRange } = require("../dist/services/performanceData");

const figures = (over = {}) => ({
  managerName: "", revenue: {}, plan: null,
  calls: { total: 10, connected: 6, missed: 4, talkSeconds: 600, analyzed: 0, avgScore: null, ...over.calls },
  ...("plan" in over ? { plan: over.plan } : {}),
});

test("the rating adds up: a team's score is weighted by calls, its plan is the sum of its members'", () => {
  const rating = buildRating({
    scope: "company",
    managers: [{ id: 1, name: "Aziz", teamId: 5 }, { id: 2, name: "Vali", teamId: 5 }, { id: 3, name: "Lola", teamId: null }],
    teams: [{ id: 5, name: "Chilonzor", teamLeadId: 9 }],
    leads: new Map([[9, "Nilufar"]]),
    performance: new Map([
      [1, figures({ calls: { analyzed: 3, avgScore: 80 }, plan: { target: 100, achieved: 50 } })],
      [2, figures({ calls: { analyzed: 1, avgScore: 40 }, plan: { target: 300, achieved: 50 } })],
      [3, figures({ calls: { volumeUnavailable: true } })],
    ]),
    analyses: [{ managerId: 1, criteria: { painScore: 3 } }, { managerId: 2, criteria: { painScore: 5 } }, { managerId: 3, criteria: { painScore: 1 } }, { managerId: null, criteria: { painScore: 1 } }],
  });
  const [team] = rating.teams;
  assert.deepEqual([team.members, team.lead, team.avgScore, team.analyzed], [2, "Nilufar", 70, 4]);
  assert.deepEqual(team.calls, { total: 20, connected: 12, talkSeconds: 1200 });
  assert.deepEqual(team.plan, { target: 400, achieved: 100, percent: 25 });
  assert.deepEqual(team.weakAreas, [{ label: "Og'riqlarni topish", calls: 2 }], "only the team's own calls");
  assert.deepEqual(rating.members.map((member) => [member.id, member.avgScore, member.plan?.percent ?? null]), [[1, 80, 50], [2, 40, 17], [3, null, null]]);
  assert.equal(rating.members[2].calls, null, "an outage is not zero calls");
});

test("criteria are averaged over the calls that have them, weakest first", () => {
  assert.deepEqual(averageCriteria([{ painScore: 4, closingScore: 9 }, { painScore: 7 }, null, { painScore: "8" }]), [
    { label: "Og'riqlarni topish", score: 5.5, low: false },
    { label: "Yopish urinishi", score: 9, low: false },
  ]);
  assert.equal(averageCriteria([{ painScore: 5 }])[0].low, true);
  assert.deepEqual(averageCriteria([]), []);
});

test("a plan month is a Tashkent month, and January follows December", () => {
  assert.deepEqual(previousMonth({ year: 2027, month: 1 }), { year: 2026, month: 12 });
  assert.deepEqual(previousMonth({ year: 2026, month: 12 }), { year: 2026, month: 11 });
  const { from, to } = planMonthRange({ year: 2026, month: 12 });
  assert.deepEqual([from.toISOString(), to.toISOString()], ["2026-11-30T19:00:00.000Z", "2026-12-31T19:00:00.000Z"]);
});

test("the rating is for those who lead; a manager outside the scope is a plain 404", async (t) => {
  t.mock.method(console, "error", () => {});
  const deps = {
    loadRating: async (who, period) => ({ period }),
    loadRatingRevenue: async () => { throw new Error("amo down"); },
    loadMemberCriteria: async (who, id) => (id === 5 ? [] : null),
  };
  await withServer(miniApp(access(false, person("MANAGER")), {}, deps), async (base) => {
    for (const url of ["rating?period=week", "rating/revenue?period=week", "rating/5?period=week"]) assert.equal((await get(base, `/api/app/${url}`, signedIn())).status, 403, url);
  });
  await withServer(miniApp(access(false, person("TEAMLEAD")), {}, deps), async (base) => {
    assert.deepEqual((await get(base, "/api/app/rating?period=week", signedIn())).body, { period: "week" });
    assert.equal((await get(base, "/api/app/rating?period=year", signedIn())).status, 404);
    assert.deepEqual((await get(base, "/api/app/rating/revenue?period=week", signedIn())).body, { error: "amo_unavailable" });
    assert.deepEqual((await get(base, "/api/app/rating/5?period=week", signedIn())).body, []);
    for (const id of ["6", "x"]) assert.equal((await get(base, `/api/app/rating/${id}?period=week`, signedIn())).status, 404, id);
  });
});

test("plans are set by administrators and ROPs only, for listed managers and sane sums", async (t) => {
  t.mock.method(console, "log", () => {});
  const saved = [];
  const deps = {
    loadPlans: async (who, month) => [month],
    savePlan: async (who, input) => { if (input.managerId !== 7) return false; saved.push(input); return true; },
  };
  const good = { managerId: 7, month: "2026-12", amountTarget: 85_000_000 };
  for (const role of ["MANAGER", "TEAMLEAD"]) {
    await withServer(miniApp(access(false, person(role)), {}, deps), async (base) => {
      assert.equal((await get(base, "/api/app/plans?month=2026-12", signedIn())).status, 403, role);
      assert.equal((await post(base, "/api/app/plans", good)).status, 403, role);
    });
  }
  assert.equal(saved.length, 0);
  await withServer(miniApp(access(false, person("ROP")), {}, deps), async (base) => {
    assert.deepEqual((await get(base, "/api/app/plans?month=2026-12", signedIn())).body, [{ year: 2026, month: 12 }]);
    for (const month of ["", "2026-13", "x"]) assert.equal((await get(base, `/api/app/plans?month=${month}`, signedIn())).status, 400, month);
    assert.deepEqual((await post(base, "/api/app/plans", good)).body, { ok: true });
    assert.equal((await post(base, "/api/app/plans", { ...good, managerId: 8 })).status, 404);
    for (const over of [{ amountTarget: 0 }, { amountTarget: 1.5 }, { amountTarget: 100_000_000_001 }, { amountTarget: "5" }, { month: "2026-00" }, { managerId: null }]) {
      assert.equal((await post(base, "/api/app/plans", { ...good, ...over })).status, 400, JSON.stringify(over));
    }
    assert.equal((await post(base, "/api/app/plans", { ...good, amountTarget: null })).status, 403, "only the owner removes a plan");
  });
  asOwner(t);
  await withServer(miniApp(access(true, null), {}, deps), async (base) => {
    assert.equal((await post(base, "/api/app/plans", { ...good, amountTarget: null })).status, 200);
  });
  const month = { year: 2026, month: 12 };
  assert.deepEqual(saved, [{ managerId: 7, month, amountTarget: 85_000_000 }, { managerId: 7, month, amountTarget: null }]);
});

test("actions with a screen of their own are marked, and only those the user has the screen for", () => {
  const { buildProfile } = require("../dist/miniapp/profile");
  const marked = (who) => buildProfile(who, "").sections.flatMap((section) => section.actions).filter((action) => action.inApp).map((action) => action.id);
  const rop = buildProfile(access(false, person("ROP")), "");
  assert.deepEqual(rop.screens, ["calls", "coach", "rating", "plans", "people", "phoenix"]);
  assert.deepEqual(marked(access(false, person("ROP"))).sort(), [
    "all_mistakes", "all_rating", "ask", "ask", "ask", "ask", "inactivity_lead", "inactivity_limit", "inactivity_off", "inactivity_on", "inactivity_status", "inactivity_switch",
    "plans", "rating_list", "rating_toggle", "rating_toggle", "rop_ask", "rop_manager", "rop_team_mistakes", "rop_team_rating", "set_plan", "teams",
  ]);
  assert.deepEqual(buildProfile(access(false, person("TEAMLEAD")), "").screens, ["calls", "coach", "rating", "people"]);
  assert.deepEqual(marked(access(false, person("TEAMLEAD"))).sort(), ["ask", "ask", "ask", "ask", "ask_manager", "team", "team_manager", "team_mistakes", "team_rate", "team_rating"]);
  assert.deepEqual(marked(access(false, person("MANAGER"))), ["ask", "ask", "ask", "ask"]);
});

test("clearing a cache makes the next read fresh", async () => {
  let reads = 0;
  const cache = createTtlCache(60_000);
  const read = () => cache("k", async () => { reads += 1; return reads; });
  assert.deepEqual([await read(), await read()], [1, 1]);
  cache.clear();
  assert.equal(await read(), 2);
});

/** Rights of the real rules, people and changes in memory. */
function peopleStore() {
  const calls = [];
  const { rightsOf } = require("../dist/miniapp/people");
  const record = (name, answer) => async (...args) => { calls.push([name, ...args.slice(0, -1)]); assert.deepEqual(args.at(-1), { telegramUserId: "777", source: "app" }); return answer; };
  return {
    calls,
    // Person 8 is outside a team lead's team; person 9 is unknown to amoCRM.
    loadPeople: async (who) => ({ can: rightsOf(who), people: [{ id: 7, amoUserId: 70 }, { id: 9, amoUserId: null }, ...(rightsOf(who).reports ? [{ id: 8, amoUserId: 80 }] : [])], teams: [], admins: [] }),
    changePerson: record("change", true),
    appointTeamLead: record("appoint", { id: 1, name: "t" }),
    deleteTeam: async (id, actor) => (id === 1 ? record("deleteTeam", { name: "t", members: [] })(id, actor) : null),
    addAdmin: record("addAdmin", "added"),
    removeAdmin: async (id) => ({ 1: "superadmin", 2: "missing" }[id] ?? "removed"),
    reissueCode: async (target, actor) => (target.id === 7 ? record("code", { code: "123456", managerName: "x" })(target, actor) : null),
    editPerson: async (id, details, actor) => (details.internalNumber === "101" ? "taken" : record("edit", "saved")(id, details, actor)),
    createPerson: async (input, actor) => (input.amoUserId === 70 ? "taken" : record("create", 12)(input, actor)),
    deletePerson: async (id, actor) => ({ 8: "in_use", 99: "missing" }[id] ?? record("delete", "saved")(id, actor)),
    saveTeam: async (input, actor) => (input.id === 99 ? null : record("team", { id: 1, changedRoles: [7] })(input, actor)),
    loadChanges: async (limit) => ({ changes: [], hasMore: false, limit }),
    telegramIdOf: async () => null,
  };
}

test("people: each role changes only what its commands allow", async () => {
  const update = (base, body) => post(base, "/api/app/people/update", body).then((answer) => answer.status);
  const as = async (who, run) => {
    const store = peopleStore();
    await withServer(miniApp(who, {}, { peopleStore: store }), (base) => run(base, store));
  };
  await as(access(false, person("MANAGER")), async (base) => {
    assert.equal((await get(base, "/api/app/people", signedIn())).status, 403);
    assert.equal(await update(base, { id: 7, rate: 5 }), 403);
  });
  await as(access(false, person("TEAMLEAD")), async (base, { calls }) => {
    assert.equal(await update(base, { id: 7, rate: 2_500_000 }), 200);
    assert.equal(await update(base, { id: 8, rate: 2_500_000 }), 404, "somebody else's team");
    for (const body of [{ role: "ROP" }, { teamId: null }, { inReports: false }, { rate: 5, role: "ROP" }]) assert.equal(await update(base, { id: 7, ...body }), 403, JSON.stringify(body));
    assert.equal(calls.length, 1);
  });
  await as(access(false, person("ROP")), async (base, { calls }) => {
    assert.equal(await update(base, { id: 8, inReports: false }), 200);
    assert.equal(await update(base, { id: 8, rate: 5 }), 403);
    for (const [url, body] of [["code", { id: 7 }], ["teams/remove", { id: 1 }], ["admins", { telegramUserId: "55555" }], ["admins/remove", { telegramUserId: "55555" }]]) {
      assert.equal((await post(base, `/api/app/people/${url}`, body)).status, 403, url);
    }
    assert.equal((await get(base, "/api/app/people/log?limit=50", signedIn())).status, 403);
    assert.equal(calls.length, 1);
  });
});

test("people: an administrator's changes, and what is refused", async () => {
  const store = peopleStore();
  await withServer(miniApp(access(true, null), {}, { peopleStore: store }), async (base) => {
    const send = (url, body) => post(base, `/api/app/people/${url}`, body);
    assert.equal((await send("update", { id: 7, role: "ROP", teamId: null })).status, 200);
    assert.equal((await send("update", { id: 7, role: "TEAMLEAD", teamId: 3, rate: 9 })).status, 200);
    assert.deepEqual((await send("code", { id: 7 })).body, { code: "123456" });
    assert.equal((await send("teams/remove", { id: 1 })).status, 200);
    // Through JSON: fields that were not sent are undefined.
    assert.deepEqual(JSON.parse(JSON.stringify(store.calls)), [
      ["change", 7, { role: "ROP", teamId: null }],
      // A team lead goes with their own team, not with the chosen one.
      ["appoint", 7], ["change", 7, { rate: 9 }],
      ["code", { id: 7 }],
      ["deleteTeam", 1],
    ]);
    for (const body of [{}, { id: 7, role: "ADMIN" }, { id: 7, rate: 0 }, { id: 7, rate: "5" }, { id: 7, teamId: 0 }, { id: 7, inReports: 1 }]) {
      assert.equal((await send("update", body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await send("update", { id: 99, role: "ROP" })).status, 404);
    assert.equal((await send("code", { id: 9 })).status, 404, "no such person, no code");
    assert.equal((await send("teams/remove", { id: 2 })).status, 404);
    assert.equal((await send("admins", { telegramUserId: "@name" })).status, 400);
    assert.equal((await send("admins", { managerId: 7 })).status, 404, "not linked with Telegram");
    assert.equal((await send("admins/remove", { telegramUserId: "1" })).status, 403, "the owner");
    assert.equal((await send("admins/remove", { telegramUserId: "2" })).status, 404);
    assert.equal((await get(base, "/api/app/people/log?limit=50", signedIn())).body.limit, 50);
    for (const limit of ["", "0", "501", "x"]) assert.equal((await get(base, `/api/app/people/log?limit=${limit}`, signedIn())).status, 400, limit);
  });
});

/** The caller, 777, is the chief administrator for the rest of the test. */
function asOwner(t) {
  const before = process.env.ADMIN_TELEGRAM_ID;
  t.after(() => { if (before === undefined) delete process.env.ADMIN_TELEGRAM_ID; else process.env.ADMIN_TELEGRAM_ID = before; });
  process.env.ADMIN_TELEGRAM_ID = "777";
}

const OWNER_REQUESTS = [
  ["people/update", { id: 7, name: "Aziz" }], ["people/update", { id: 7, rate: null }], ["people/update", { id: 7, active: false }],
  ["people/create", { name: "Yangi", teamId: null, amoUserId: null, internalNumber: "120" }], ["people/remove", { id: 7 }],
  ["people/teams/save", { id: null, name: "Yangi", leadId: 7, memberIds: [7] }],
  ["calls/update", { id: 5, criteria: { painScore: 7 } }], ["calls/remove", { id: 5 }],
];
const callStore = (calls) => ({
  editCall: async (id, changes) => { calls.push(["editCall", id, changes]); if (changes.dealId === 1) throw new Error("amo"); return changes.dealId === 2 ? "no_deal" : "saved"; },
  deleteCall: async (id) => { calls.push(["deleteCall", id]); return id === 5; },
});

test("an ordinary administrator cannot do what is the owner's", async () => {
  const store = peopleStore(), calls = [];
  await withServer(miniApp(access(true, null), {}, { peopleStore: store, callStore: callStore(calls) }), async (base) => {
    for (const [url, body] of OWNER_REQUESTS) assert.equal((await post(base, `/api/app/${url}`, body)).status, 403, url);
    assert.equal((await get(base, "/api/app/me", signedIn())).body.owner, false);
  });
  assert.deepEqual([store.calls, calls], [[], []]);
});

test("the owner edits and deletes people, teams and calls", async (t) => {
  t.mock.method(console, "error", () => {});
  asOwner(t);
  const store = peopleStore(), calls = [];
  await withServer(miniApp(access(true, null), {}, { peopleStore: store, callStore: callStore(calls) }), async (base) => {
    const send = (url, body) => post(base, `/api/app/${url}`, body);
    assert.equal((await get(base, "/api/app/me", signedIn())).body.owner, true);
    for (const [url, body] of OWNER_REQUESTS) assert.equal((await send(url, body)).status, 200, url);
    assert.deepEqual(JSON.parse(JSON.stringify(store.calls)).filter(([name]) => name !== "change"), [
      ["edit", 7, { name: "Aziz" }], ["edit", 7, { active: false }],
      ["create", { name: "Yangi", teamId: null, amoUserId: null, internalNumber: "120" }], ["delete", 7],
      ["team", { id: null, name: "Yangi", leadId: 7, memberIds: [7] }],
    ]);
    const refused = [
      ["people/update", { id: 7, internalNumber: "101" }, 409, "taken"], ["people/update", { id: 7, name: " " }, 400, "invalid"],
      ["people/update", { id: 7, internalNumber: "+998" }, 400, "invalid"], ["people/update", { id: 7, amoUserId: 3_000_000_000 }, 400, "invalid"],
      ["people/create", { name: "A", teamId: null, amoUserId: 70, internalNumber: null }, 409, "taken"],
      ["people/remove", { id: 8 }, 409, "in_use"], ["people/remove", { id: 99 }, 404, "not_found"],
      ["people/teams/save", { id: 99, name: "A", leadId: null, memberIds: [] }, 404, "not_found"],
      ["calls/update", { id: 5, dealId: 1 }, 503, "amo_unavailable"], ["calls/update", { id: 5, dealId: 2 }, 404, "no_deal"],
      ["calls/update", { id: 5, criteria: { painScore: 11 } }, 400, "invalid"], ["calls/update", { id: 5, criteria: { other: 5 } }, 400, "invalid"],
      ["calls/remove", { id: 6 }, 404, "not_found"],
    ];
    for (const [url, body, status, error] of refused) assert.deepEqual(await send(url, body), { status, body: { error } }, JSON.stringify(body));
  });
});

test("the attendance spreadsheet is the owner's: read, linked, moved into teams", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const env = { DAVOMAT_API_URL: "https://sheet.example/exec", DAVOMAT_API_KEY: "secret" };
  const done = [];
  const staffStore = {
    loadStaff: async () => ({ syncedAt: null, staff: [], teams: [] }), loadDeliveries: async () => ({ sent: 0, waiting: [] }),
    syncStaff: async () => { if (done.includes("sync")) throw new Error("down"); done.push("sync"); }, deliverArrivalsSoon: (now) => done.push(["deliver", now]),
    linkStaff: async (links) => { done.push(links); return links[0].staffId !== "404"; },
    applyTeams: async (teams) => { done.push(teams); return { teams: 1, moved: 2, changedRoles: [] }; }, telegramIdOf: async () => null,
  };
  const status = async (base, path, body) => (await post(base, `/api/app/staff${path}`, body)).status;
  await withServer(miniApp(access(true, null), env, { staffStore }), async (base) => {
    assert.equal((await get(base, "/api/app/staff", signedIn())).status, 403, "an ordinary administrator");
    assert.equal(await status(base, "/teams", { teams: [{ name: "A", leadId: null }] }), 403);
  });
  asOwner(t);
  await withServer(miniApp(access(true, null), env, { staffStore }), async (base) => {
    const { body } = await get(base, "/api/app/staff", signedIn());
    assert.equal(body.configured, true);
    assert.ok(!JSON.stringify(body).includes("secret"));
    assert.equal(await status(base, "/refresh", {}), 200);
    assert.equal(await status(base, "/refresh", {}), 503);
    assert.equal(await status(base, "/link", { links: [{ staffId: "1", managerId: 5 }] }), 200);
    assert.equal(await status(base, "/link", { links: [{ staffId: "404", managerId: null }] }), 404);
    assert.equal(await status(base, "/link", { links: [{ staffId: "1", managerId: 5 }, { staffId: "2", managerId: 5 }] }), 400);
    assert.equal(await status(base, "/teams", { teams: [{ name: "A", leadId: 5 }, { name: "B", leadId: 5 }] }), 400, "nobody leads two teams");
    assert.equal(await status(base, "/teams", { teams: [{ name: "A", leadId: 5 }] }), 200);
  });
  assert.deepEqual(done.filter((item) => item[0] === "deliver"), [["deliver", true], ["deliver", true]]);
  await withServer(miniApp(access(true, null), {}, { staffStore }), async (base) => assert.equal(await status(base, "/refresh", {}), 404, "not configured"));
});

test("Phoenix is run by administrators and ROPs; the limit stays within the slot table", async () => {
  const calls = [];
  const record = (name) => async (value) => { calls.push([name, value]); };
  const state = { paused: true, dailyCapDisabled: false, dailyCapExplicit: false, dailyLimit: null, changedBy: "8", changedAt: new Date("2026-12-22T08:00:00Z") };
  const status = {
    workerEnabled: true, movementPaused: true, dailyCapDisabled: false, testingMode: false, activationBoundary: NOW, baselineComplete: true, operationalStartDate: "2026-08-01",
    watchesByState: { watching: 12, uncertain: 1 }, dueNow: 4, dailyBucket: "b", dailyLimit: 50, dailyUsed: 7, auditsLast24h: { confirmed: 7, failed: 2 }, testSlotsUsed: 0,
  };
  const phoenixStore = {
    loadStatus: async () => status, loadSwitch: async () => state, loadNames: async () => new Map([["8", "Madina"]]),
    switchPhoenix: record("switch"), switchPhoenixCap: record("cap"), setPhoenixLimit: record("limit"),
    checkLead: async (id) => (id === 40_000 ? null : { leadId: id, kind: "never_seen" }),
  };
  await withServer(miniApp(access(false, person("TEAMLEAD")), {}, { phoenixStore }), async (base) => {
    assert.equal((await get(base, "/api/app/phoenix", signedIn())).status, 403);
    assert.equal((await post(base, "/api/app/phoenix/switch", { on: false })).status, 403);
  });
  await withServer(miniApp(access(false, person("ROP")), {}, { phoenixStore }), async (base) => {
    assert.deepEqual((await get(base, "/api/app/phoenix", signedIn())).body, {
      on: false, changedBy: "Madina", changedAt: "2026-12-22T08:00:00.000Z", limit: 50, limitValue: 50, maxLimit: 100, startLiftsLimit: true,
      used: 7, watching: 12, dueNow: 4, moved24h: 7, failed24h: 2, uncertain: 1, block: "paused",
    });
    const send = (url, body) => post(base, `/api/app/phoenix/${url}`, body).then((answer) => answer.status);
    assert.deepEqual([await send("switch", { on: true }), await send("limit", { limit: 30 }), await send("limit", { on: false })], [200, 200, 200]);
    for (const body of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: 30, on: false }, {}]) assert.equal(await send("limit", body), 400, JSON.stringify(body));
    assert.equal(await send("switch", {}), 400);
    assert.deepEqual(calls, [["switch", true], ["limit", 30], ["cap", false]]);
    assert.equal((await get(base, "/api/app/phoenix/lead/12345", signedIn())).body.kind, "never_seen");
    assert.equal((await get(base, "/api/app/phoenix/lead/12", signedIn())).status, 400);
    assert.equal((await get(base, "/api/app/phoenix/lead/40000", signedIn())).body.error, "amo_unavailable");
  });
});

test("the deal check carries the reason, the pipeline and the link", () => {
  const { toAppLeadCheck } = require("../dist/miniapp/phoenixRoutes");
  const input = { leadId: 5, now: NOW, lead: null, activationBoundary: null, watch: null, hasBaselineEvent: false, eventCount: 0, lastAudit: null };
  assert.deepEqual(toAppLeadCheck(input, "https://q.amocrm.ru/"), { leadId: 5, kind: "lead_unavailable", pipeline: null, idleDays: null, dueAt: null, url: null });
  const lead = { createdAt: NOW, updatedAt: new Date(NOW.getTime() - 4.5 * 86_400_000), pipelineId: 1, statusId: 1 };
  const check = toAppLeadCheck({ ...input, lead }, "https://q.amocrm.ru/");
  assert.deepEqual([check.kind, check.idleDays, check.url], ["outside_stages", 4, "https://q.amocrm.ru/leads/detail/5"]);
});

function coachStore(over = {}) {
  const { createStateMap, configureStateStore, createMemoryKeyValueStore } = require("../dist/bot/stateStore");
  configureStateStore(createMemoryKeyValueStore());
  const asked = [], counted = [];
  return {
    asked, counted,
    loadCoachPeople: async (who) => ({ own: who.roles.has("manager"), people: who.roles.size > 1 || who.isAdmin ? [{ id: 8, name: "Lola" }] : [] }),
    chats: createStateMap("test:coach:", 60),
    buildPrompt: async (who, subject, period) => `${subject.name}|${subject.own}|${period}`,
    chat: async (history, prompt) => { asked.push([history.length, prompt]); return `answer ${asked.length}`; },
    countQuestion: async (input) => { counted.push(input); return true; },
    ...over,
  };
}

test("the coach remembers the conversation, and only one's own questions count", async () => {
  const store = coachStore();
  await withServer(miniApp(access(false, person("ROP")), {}, { coachStore: store }), async (base) => {
    const ask = (managerId, question, period = "week") => post(base, "/api/app/coach/ask", { managerId, question, period });
    const chat = async (id) => (await get(base, `/api/app/coach/chat?managerId=${id}`, signedIn())).body;
    assert.deepEqual((await ask(null, " Eng zaif tomonim nima? ")).body, { restored: true });
    assert.equal((await ask(7, "Yana", "day")).status, 200, "one's own id is oneself");
    assert.deepEqual((await ask(8, "Lola haqida")).body, { restored: false });
    assert.deepEqual(store.asked, [[1, "Karimov Aziz|true|week"], [3, "Karimov Aziz|true|day"], [1, "Lola|false|week"]]);
    assert.deepEqual(store.counted.map(({ managerId, question }) => [managerId, question]), [[7, "Eng zaif tomonim nima?"], [7, "Yana"]]);
    assert.deepEqual(await chat(""), [
      { from: "me", text: "Eng zaif tomonim nima?" }, { from: "ai", text: "answer 1" }, { from: "me", text: "Yana" }, { from: "ai", text: "answer 2" },
    ]);
    assert.equal((await post(base, "/api/app/coach/clear", { managerId: null })).status, 200);
    assert.deepEqual([await chat(""), (await chat(8)).length], [[], 2]);
  });
});

test("the coach speaks only of people in the caller's scope and refuses bad questions", async () => {
  const store = coachStore();
  const good = { managerId: null, period: "week", question: "Savol" };
  await withServer(miniApp(access(false, person("MANAGER")), {}, { coachStore: store }), async (base) => {
    assert.deepEqual((await get(base, "/api/app/coach", signedIn())).body, { own: true, people: [] });
    assert.equal((await post(base, "/api/app/coach/ask", { ...good, managerId: 8 })).status, 404);
    assert.equal((await get(base, "/api/app/coach/chat?managerId=8", signedIn())).status, 404);
    assert.equal((await post(base, "/api/app/coach/clear", { managerId: 8 })).status, 404);
    for (const over of [{ question: " " }, { question: "x".repeat(1001) }, { question: 5 }, { period: "year" }, { managerId: "7" }]) {
      assert.equal((await post(base, "/api/app/coach/ask", { ...good, ...over })).status, 400, JSON.stringify(over).slice(0, 40));
    }
    assert.equal((await get(base, "/api/app/coach/chat?managerId=x", signedIn())).status, 400);
  });
  await withServer(miniApp(access(true, null), {}, { coachStore: store }), async (base) => {
    assert.equal((await post(base, "/api/app/coach/ask", good)).status, 404, "an administrator without calls of their own");
    assert.equal((await post(base, "/api/app/coach/ask", { ...good, managerId: 8 })).status, 200);
  });
  assert.equal(store.asked.length, 1);
});

test("a failed answer is not remembered or counted; a second question waits for the first", async (t) => {
  t.mock.method(console, "error", () => {});
  let release;
  const replies = [() => Promise.reject(new Error("429")), () => new Promise((resolve) => { release = resolve; })];
  const store = coachStore({ chat: () => replies.shift()() });
  const good = { managerId: null, period: "week", question: "Savol" };
  await withServer(miniApp(access(false, person("MANAGER")), {}, { coachStore: store }), async (base) => {
    assert.deepEqual(await post(base, "/api/app/coach/ask", good), { status: 503, body: { error: "ai_unavailable" } });
    assert.deepEqual((await get(base, "/api/app/coach/chat?managerId=", signedIn())).body, []);
    assert.equal(store.counted.length, 0);
    const first = post(base, "/api/app/coach/ask", good);
    while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(await post(base, "/api/app/coach/ask", good), { status: 409, body: { error: "busy" } });
    release("javob");
    assert.equal((await first).status, 200);
  });
});

test("a chat without a Gemini key fails in the app and stays a message in the bot", async (t) => {
  const key = process.env.GEMINI_API_KEY;
  t.after(() => { if (key !== undefined) process.env.GEMINI_API_KEY = key; });
  delete process.env.GEMINI_API_KEY;
  t.mock.method(console, "error", () => {});
  const { askGeminiWithHistory, chatWithGemini } = require("../dist/services/aiAnalysis");
  await assert.rejects(chatWithGemini([], ""), /GEMINI_API_KEY/);
  assert.match(await askGeminiWithHistory([], ""), /AI/);
});

test("prompts for the app take its period; the bot's own stay as they were", async (t) => {
  const { prisma } = require("../dist/config/database");
  const reads = [];
  // The client is a proxy: its models can be replaced, not mocked.
  const { call } = prisma;
  t.after(() => { prisma.call = call; });
  prisma.call = { findMany: async ({ where }) => { reads.push(where.startedAt.gte); return []; } };
  const { buildSupervisorAiPrompt } = require("../dist/bot/supervisorAi");
  const { buildAiSystemPrompt } = require("../dist/bot/actions/aiCoach");
  const from = new Date("2026-12-21T19:00:00Z");
  const app = await buildSupervisorAiPrompt(8, "Lola", "ROP", { from, period: "day" });
  assert.match(app, /ДАННЫЕ МЕНЕДЖЕРА \(сегодня\)/);
  assert.match(app, /на языке вопроса/);
  const bot = await buildSupervisorAiPrompt(8, "Lola", "ROP");
  assert.match(bot, /ДАННЫЕ МЕНЕДЖЕРА \(последние 7 дней\)/);
  assert.match(bot, /ВСЕГДА отвечай на РУССКОМ языке/);
  assert.match(await buildAiSystemPrompt(7, "Aziz", "day", from), /BUGUN/);
  assert.deepEqual([reads[0], reads[2]], [from, from]);
});
