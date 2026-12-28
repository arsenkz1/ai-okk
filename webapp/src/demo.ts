import { payWeeks, weekPlans } from "../../src/services/payWeeks";
import { todayDate, type Day, type DayStatus, type Person, type TeamMonth, type WeekSchedule } from "./attendance";
import { ApiError, type Action, type ErrorCode, type Profile, type Revenue, type Summary } from "./api";

/**
 * Development only: `npm run dev:webapp`, then `/app/?demo=<state>`:
 * `manager`, `teamlead`, `admin`, `new_office` (attendance not set up yet), `fresh` (first day, nothing yet), `partial` (OnlinePBX
 * and amoCRM are down), `slow` (numbers still loading), `failed` (numbers did
 * not load), `empty`, `loading`, or an error code. The production build drops
 * this file.
 */

const IN_APP = ["teams", "plans", "rating_list", "inactivity_status", "managers", "ask", "ask_manager", "rop_ask"];

const action = (id: string, label: string, hint: string | null = null, confirm = false): Action => ({ id, label, hint, confirm, inApp: IN_APP.includes(id) });

const manager: Profile = {
  name: "Abdurahmonov Muhammadyusuf Shohjahon o'g'li",
  role: "manager",
  roles: ["manager"],
  owner: false,
  team: "Yunusobod jamoasi",
  screens: ["calls", "coach", "attendance", "salary"],
  sections: [
    {
      id: "reports",
      label: "Hisobotlar",
      actions: [
        action("report", "Bugun", "Bugungi hisobot"),
        action("week", "Hafta", "So'nggi 7 kun"),
        action("month", "Oy", "Joriy oy"),
        action("period", "Davr", "Ixtiyoriy sana oralig'i"),
        action("errors", "Xatolar", "So'nggi 30 kunlik eng ko'p xatolar"),
        action("deal", "Bitim", "Bitim bo'yicha ma'lumotnoma"),
        action("my_stats", "Mening statistikam", "Qo'ng'iroq/tushum/reja hisobotim"),
      ],
    },
    { id: "ai", label: "AI-murabbiy", actions: [action("ask", "Boshlash (30 kun)", "AI-murabbiy: so'nggi 30 kun")] },
  ],
};

const admin: Profile = {
  owner: true,
  name: "Dilnoza",
  role: "admin",
  roles: ["admin"],
  team: null,
  screens: ["calls", "coach", "rating", "plans", "team_attendance", "salary", "people", "phoenix"],
  sections: [
    manager.sections[0],
    { id: "company", label: "Kompaniya", actions: [action("teams", "Jamoalar", "Barcha jamoalar"), action("plans", "Rejalar", "Barcha rejalar"), action("rop_ask", "Menejer haqida AI-savol"), action("rating_list", "Reyting ro'yxati"), action("sync_stages", "Bosqichlarni sinxronlash")] },
    { id: "phoenix", label: "Feniks", actions: [action("inactivity_status", "Feniks holati")] },
    { id: "users", label: "Foydalanuvchilar", actions: [action("managers", "Menejerlar"), action("analyze_deal", "Bitimni tahlil qilish")] },
    { id: "sync", label: "Sinxronizatsiya", actions: [action("sync_managers", "PBX menejerlar", "OnlinePBX dan sinxronlash va Google Sheet yangilash")] },
  ],
};

const teamlead: Profile = {
  ...manager,
  name: "Karimova Nilufar",
  role: "teamlead",
  roles: ["teamlead"],
  screens: ["calls", "coach", "rating", "people"],
  sections: [
    manager.sections[0],
    manager.sections[1],
    { id: "team", label: "Jamoa", actions: [action("team_add", "Jamoaga biriktirish"), action("ask_manager", "Jamoa menejeri haqida AI-savol")] },
  ],
};

const own: Summary = {
  scope: "own",
  calls: { volume: { total: 47, connected: 31, talkSeconds: 7_920 }, analyzed: 9, avgScore: 68 },
  plan: { target: 85_000_000, achieved: 53_400_000, percent: 63 },
  weakAreas: [
    { label: "Og'riqlarni topish", calls: 6 },
    { label: "Yopish urinishi", calls: 4 },
    { label: "Ehtiyojni aniqlash", calls: 3 },
  ],
  month: 12,
  daysLeft: 10,
};

const company: Summary = {
  ...own,
  scope: "company",
  calls: { volume: { total: 1_284, connected: 873, talkSeconds: 214_380 }, analyzed: 236, avgScore: 64 },
  plan: { target: 1_450_000_000, achieved: 1_087_300_000, percent: 75 },
  weakAreas: [
    { label: "Og'riqlarni topish", calls: 131 },
    { label: "Yopish urinishi", calls: 97 },
    { label: "Shoshilinchlik", calls: 88 },
  ],
};

const never = new Promise<never>(() => undefined);

// --- Rating and plans ---

function demoRating(isAdmin: boolean) {
  const members = people.filter((person) => isAdmin || person.teamId === 1).map(({ id, name, teamId }) => ({
    id, name, teamId,
    calls: { total: 214 - id * 23, connected: 150 - id * 17, talkSeconds: 33_000 - id * 2_900 },
    analyzed: id === 7 ? 0 : 31 - id * 3,
    avgScore: id === 7 ? null : 44 + ((id * 13) % 45),
    plan: id === 6 ? null : { target: 85_000_000, achieved: 9_600_000 * (id + 3), percent: Math.round((9_600_000 * (id + 3)) / 850_000) },
  }));
  const teams = [{ id: 1, name: "Yunusobod jamoasi", lead: "Karimova Nilufar" }, { id: 2, name: "Chilonzor jamoasi", lead: null }]
    .filter((team) => isAdmin || team.id === 1)
    .map((team, index) => ({
      ...team, members: members.filter((member) => member.teamId === team.id).length,
      calls: { total: 512 - index * 90, connected: 390 - index * 60, talkSeconds: 88_000 }, analyzed: 84 - index * 20, avgScore: 66 - index * 4,
      plan: { target: 340_000_000, achieved: 214_000_000 + index * 40_000_000, percent: 63 + index * 12 }, weakAreas: company.weakAreas.map((area) => ({ ...area, calls: Math.round(area.calls / 3) })),
    }));
  return { scope: isAdmin ? "company" : "team", members, teams };
}

const demoPlans = () => people.map(({ id, name, teamId, team }) => ({
  managerId: id, name, teamId, team,
  target: id > 5 ? null : 85_000_000, achieved: id > 5 ? null : 9_600_000 * (id + 3), previous: id === 7 ? null : 80_000_000,
}));

// --- Calls ---

const deals = ["Akbarov Sardor, ingliz tili kursi", null, "Mirzayeva Gulnora Baxtiyorovna, IT-kurs, kechki guruh", "Tolipov J."];
const demoCall = (index: number, isAdmin: boolean) => ({
  id: index + 1,
  startedAt: new Date(Date.now() - index * 5_400_000).toISOString(),
  durationSeconds: 512 + index * 97,
  direction: "outbound",
  score: 41 + ((index * 17) % 55),
  manager: isAdmin ? people[index % people.length].name : manager.name,
  deal: deals[index % deals.length],
});

function demoCalls(path: string, isAdmin: boolean) {
  const query = new URLSearchParams(path.split("?")[1]);
  const limit = Number(query.get("limit"));
  const name = people.find((person) => person.id === Number(query.get("managerId")))?.name;
  const calls = Array.from({ length: 41 }, (_, index) => demoCall(index, isAdmin)).filter((call) => !name || call.manager === name);
  if (path.includes("sort=score")) calls.sort((left, right) => left.score - right.score);
  return {
    scope: isAdmin ? "company" : "own",
    managers: isAdmin ? people.map(({ id, name }) => ({ id, name })) : [],
    calls: calls.slice(0, limit),
    hasMore: limit < calls.length,
  };
}

const demoReview = (id: number) => ({
  ...demoCall(id - 1, true),
  managerId: ((id - 1) % people.length) + 1,
  dealId: 48_210_733,
  dealUrl: "https://example.amocrm.ru/leads/detail/1",
  summary: "Mijoz farzandi uchun ingliz tili kursini so'radi. Narx aytilgach, o'ylab ko'rishini bildirdi, keyingi qo'ng'iroq kelishilmadi.",
  criteria: [["Salomlashish", 9], ["Ehtiyojni aniqlash", 6], ["Og'riqlarni topish", 3], ["Taqdimot", 7], ["E'tirozlar bilan ishlash", 5], ["Yopish urinishi", 4]]
    .map(([label, score], index) => ({ key: `k${index}`, label, score, low: Number(score) <= 5 })),
  strengths: ["Suhbatni o'z ismi va markaz nomi bilan boshladi.", "Kurs jadvalini aniq tushuntirdi."],
  weaknesses: ["Narxni ehtiyoj aniqlanmasdan oldin aytdi.", "Keyingi qadam uchun sana belgilamadi."],
  advice: ["Narxdan oldin so'rang: «Farzandingizga ingliz tili nima uchun kerak?»", "Suhbat oxirida aniq kun va soatni kelishing."],
});

// --- Attendance ---

const week: WeekSchedule = [0, 1, 2, 3, 4, 5, 6].map((day) => (day === 6 ? null : { start: 540, end: day === 5 ? 900 : 1080 }));
const people: Person[] = [
  "Abdurahmonov Muhammadyusuf Shohjahon o'g'li", "Karimova Nilufar", "Rasulov Jasur", "Saidova Madina", "Tosheva Kamola", "Yusupov Bekzod", "Zokirov Otabek",
].map((name, index) => ({
  id: index + 1, name, teamId: index % 2 === 0 ? 1 : 2, team: index % 2 === 0 ? "Yunusobod jamoasi" : "Chilonzor jamoasi",
  linked: index !== 5, schedule: index === 6 ? null : week,
}));

function demoDay(managerId: number, date: string): Day {
  const number = Number(date.slice(8));
  const weekday = (new Date(date).getUTCDay() + 6) % 7;
  const shift = week[weekday];
  const today = todayDate();
  const luck = (managerId * 7 + number * 5) % 11;
  const status: DayStatus = !shift ? "off" : date > today ? "planned" : luck === 0 ? "absent" : luck < 3 ? "late" : luck === 4 && date === today ? "waiting" : "on_time";
  const lateMinutes = status === "late" ? 11 + number : null;
  const arrived = status === "late" || status === "on_time";
  return {
    managerId, date, status, shift, lateMinutes,
    arrivedAt: arrived ? new Date(Date.parse(`${date}T04:00:00Z`) + (lateMinutes ?? -(number % 9)) * 60_000).toISOString() : null,
    source: arrived ? (["live", "app", "point", "admin"] as const)[managerId % 4] : null,
    office: arrived && managerId % 4 !== 3 ? "Bosh ofis" : null,
    distanceMeters: arrived && managerId % 4 !== 3 ? 18 + number : null,
  };
}

function demoMonth(path: string, managerIds: number[]): Day[] {
  const month = path.split("month=")[1];
  const [year, number] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return managerIds.flatMap((id) => Array.from({ length: count }, (_, index) => demoDay(id, `${month}-${String(index + 1).padStart(2, "0")}`)));
}

let arrivedAt: string | null = null;

function demoAttendance(state: string, path: string): unknown {
  if (path === "/attendance/check-in") {
    arrivedAt = new Date().toISOString();
    return { kind: "accepted" };
  }
  if (path === "/attendance/today") {
    return { ...demoDay(1, todayDate()), status: arrivedAt ? "on_time" : "absent", shift: week[0], arrivedAt, lateMinutes: null } satisfies Day;
  }
  if (path.startsWith("/attendance/me")) return { today: todayDate(), days: demoMonth(path, [1]) };
  if (!path.startsWith("/attendance/month")) return { ok: true };
  const isNew = state === "new_office";
  return {
    today: todayDate(),
    people: isNew ? people.map((person) => ({ ...person, schedule: null })) : people,
    days: isNew ? [] : demoMonth(path, [1, 2, 3, 4, 5, 6]),
    offices: isNew ? [] : [{ id: 1, name: "Bosh ofis", latitude: 41.311081, longitude: 69.240562, radiusMeters: 200 }],
    settings: { graceMinutes: 10, liveOnly: false },
  } satisfies TeamMonth;
}

function demoSalary(path: string, state: string, isAdmin: boolean): Promise<unknown> {
  const [year, month] = todayDate().split("-").map(Number);
  const shown = path.endsWith("current") ? { year, month } : month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const all = payWeeks(shown);
  const weeks = all.filter((week) => week.from <= todayDate());
  if (path.startsWith("/salary/sales")) {
    if (state === "partial") return Promise.reject(new ApiError("amo_unavailable"));
    return Promise.resolve(isAdmin ? null : weeks.map((_, index) => [25_041_000, 14_300_000, 22_600_000, 4_797_000, 0][index]));
  }
  const plans = weekPlans(130_000_000, all);
  return Promise.resolve({
    rate: isAdmin || state === "fresh" ? null : 3_000_000,
    weeks: isAdmin ? [] : weeks.map(({ from, to, workdays }, index) => ({
      from, to, plan: state === "fresh" ? null : plans[index], days: state === "fresh" ? null : to < todayDate() ? workdays : 1,
    })),
  });
}

// --- People and Phoenix ---

let demoOn = true;

const demoPeople = (isAdmin: boolean) => ({
  you: "100000002",
  can: { manage: isAdmin, rates: true, reports: isAdmin },
  people: people.filter((person) => isAdmin || person.teamId === 1).map(({ id, name, teamId }) => ({
    id, name, teamId: id === 7 ? null : teamId, role: id === 2 ? "TEAMLEAD" : id === 4 ? "ROP" : "MANAGER",
    active: id !== 6, inReports: id !== 4, telegram: id === 5 ? "issued" : id === 7 ? "none" : "linked", amoUserId: 12_695_650 + id, internalNumber: id === 6 ? null : String(100 + id), syncLocked: id === 3, rate: id > 4 ? null : 2_500_000 + id * 250_000,
  })),
  teams: [{ id: 1, name: "Yunusobod jamoasi", leadId: 3 }, { id: 2, name: "Chilonzor jamoasi", leadId: 2 }].filter((team) => isAdmin || team.id === 1),
  admins: isAdmin ? [
    { telegramUserId: "100000001", name: null, addedBy: null, owner: true },
    { telegramUserId: "100000002", name: "Saidova Madina", addedBy: "ID 100000001", owner: false },
  ] : [],
});

const demoLog = {
  hasMore: true,
  changes: [
    ["plan", "Karimova Nilufar, 2026-12", "80000000", "85000000"], ["call_edited", "Rasulov Jasur, 2026-12-21 14:35", "58", "66"], ["sync", "Saidova Madina", "yes", "no"], ["attendance_rules", "Davomat", "10", "15+live"], ["team_lead", "Chilonzor jamoasi", null, "Karimova Nilufar"],
    ["phoenix_limit", null, "50", "30"], ["rate", people[0].name, null, "2750000"], ["role", "Karimova Nilufar", "MANAGER", "TEAMLEAD"],
    ["team", "Zokirov Otabek", "Chilonzor jamoasi", null], ["code", "Tosheva Kamola", null, null], ["phoenix", null, "off", "on"], ["phoenix_sweep", null, null, "41"],
  ].map(([action, target, before, after], index) => ({
    id: 100 - index, at: new Date(Date.now() - index * 9_000_000).toISOString(), by: index % 3 === 2 ? "ID 100000001" : "Saidova Madina", source: index % 2 ? "bot" : "app", action, target, before, after,
  })),
};

const demoStaff = {
  configured: true, attendance: true, syncedAt: new Date(Date.now() - 4_000_000).toISOString(),
  staff: [
    { id: "28", name: "Ibrohimova Iroda", role: "Menejer", team: "Otabek ROP", hasPhone: true, managerId: null, guessId: null },
    { id: "31", name: "Tosheva Kamola Baxtiyor qizi", role: "Menejer", team: "Nilufar ROP", hasPhone: true, managerId: null, guessId: 5 },
    ...people.filter(({ id }) => id < 5).map(({ id, name }) => ({ id: String(id), name, role: id === 2 ? "ROP" : "Menejer", team: id % 2 ? "Otabek ROP" : "Nilufar ROP", hasPhone: id !== 3, managerId: id, guessId: null })),
  ],
  teams: [{ name: "Nilufar ROP", leadId: 2, teamId: 2 }, { name: "Otabek ROP", leadId: null, teamId: null }],
  deliveries: {
    sent: 18,
    waiting: [
      { managerId: 7, arrivedAt: `${todayDate()}T04:12:00Z`, reason: "NOT_LINKED" }, { managerId: 1, arrivedAt: `${todayDate()}T04:31:00Z`, reason: "NOT_FOUND" },
      { managerId: 4, arrivedAt: `${todayDate()}T04:44:00Z`, reason: null },
    ],
  },
};

function demoPhoenix(path: string, state: string): unknown {
  if (path === "/phoenix/switch") {
    demoOn = !demoOn;
    return { ok: true };
  }
  if (path.startsWith("/phoenix/lead/")) {
    return { leadId: 48210733, kind: "due_waiting", pipeline: "UZUM", idleDays: 6, dueAt: new Date(Date.now() - 260_000_000).toISOString(), url: "https://example.amocrm.ru/leads/detail/48210733" };
  }
  if (path !== "/phoenix") return { ok: true };
  const isNew = state === "new_office";
  return {
    on: demoOn, changedBy: "Saidova Madina", changedAt: new Date(Date.now() - 90_000_000).toISOString(), limit: isNew ? null : 50, limitValue: 50, maxLimit: 100, startLiftsLimit: !demoOn,
    used: isNew ? 12 : 50, watching: demoOn ? 1_318 : 0, dueNow: demoOn ? 74 : 0, moved24h: 50, failed24h: isNew ? 2 : 0, uncertain: 0, block: !demoOn ? "paused" : isNew ? null : "limit_spent",
  };
}

// --- AI coach ---

const demoAnswer = `**Eng zaif joying: og'riqlarni topish** (o'rtacha 3,4 / 10).

So'nggi qo'ng'iroqlarda narxni ehtiyoj aniqlanmasdan oldin aytgansan. Buning o'rniga:

* Avval so'ra: «Farzandingizga ingliz tili **nima uchun** kerak?»
* Javobdan keyin 2–3 soniya jim tur.
* Narxni faqat ehtiyoj aytilgandan keyin bog'lab ayt.

Ertaga birinchi 5 qo'ng'iroqda shuni sinab ko'r.`;
const demoChat: Array<{ from: "me" | "ai"; text: string }> = [];

function demoCoach(path: string, isAdmin: boolean, body: unknown): Promise<unknown> {
  if (path === "/coach") return Promise.resolve({ own: !isAdmin, people: isAdmin ? people.map(({ id, name }) => ({ id, name })) : [] });
  if (path === "/coach/ask") {
    const { question } = body as { question: string };
    if (question.includes("xato")) return Promise.reject(new ApiError("ai_unavailable"));
    if (question.includes("kut")) return never;
    demoChat.push({ from: "me", text: question }, { from: "ai", text: demoAnswer });
    return Promise.resolve({ restored: question.includes("huquq") });
  }
  if (path === "/coach/clear") demoChat.length = 0;
  return Promise.resolve([...demoChat]);
}

export function demoRequest(state: string, path: string, body?: unknown): Promise<unknown> {
  const known = ["manager", "teamlead", "admin", "plain_admin", "new_office", "fresh", "partial", "slow", "failed", "empty"].includes(state);
  if (state === "loading") return never;
  if (!known) return Promise.reject(new ApiError(state as ErrorCode));

  const isAdmin = state === "admin" || state === "plain_admin" || state === "new_office";
  if (path === "/me" && state === "plain_admin") return Promise.resolve({ ...admin, owner: false });
  if (path === "/me") return Promise.resolve(state === "empty" ? { ...manager, screens: [], sections: [] } : isAdmin ? admin : state === "teamlead" ? teamlead : manager);
  if (path === "/actions") return Promise.resolve({ ok: true });
  if (state === "slow") return never;
  if (state === "failed") return Promise.reject(new ApiError("network"));

  if (path.startsWith("/calls?")) return Promise.resolve(demoCalls(path, isAdmin));
  if (path === "/calls/update" || path === "/calls/remove") return Promise.resolve({ ok: true });
  if (path.startsWith("/calls/")) return Promise.resolve(demoReview(Number(path.split("/")[2])));
  if (path.startsWith("/rating/revenue")) {
    return Promise.resolve(people.map(({ id }) => ({ managerId: id, wonCount: id === 6 ? null : 9 - id, wonAmount: id === 6 ? null : 61_400_000 - id * 7_300_000 })));
  }
  if (path.startsWith("/rating?")) return Promise.resolve(demoRating(isAdmin));
  if (path.startsWith("/rating/")) return Promise.resolve([["Og'riqlarni topish", 3.4], ["Yopish urinishi", 4.9], ["Ehtiyojni aniqlash", 5.8], ["Taqdimot", 7.2], ["Kontekst", 8.6]].map(([label, score]) => ({ label, score, low: Number(score) <= 5 })));
  if (path === "/plans") return Promise.resolve({ ok: true });
  if (path.startsWith("/plans")) return Promise.resolve(demoPlans());
  if (path.startsWith("/coach")) return demoCoach(path, isAdmin, body);
  if (path === "/staff") return Promise.resolve(state === "new_office" ? { ...demoStaff, configured: false, syncedAt: null, staff: [], teams: [], deliveries: { sent: 0, waiting: [] } } : demoStaff);
  if (path === "/staff/refresh") return Promise.reject(new ApiError("sheet_unavailable"));
  if (path === "/staff/teams") return Promise.resolve({ teams: 2, moved: 3 });
  if (path.startsWith("/staff/")) return Promise.resolve({ ok: true });
  if (path === "/people/create") return Promise.resolve({ id: 5 });
  if (path === "/people/remove") return Promise.reject(new ApiError("in_use"));
  if (path === "/people/code") return Promise.resolve({ code: "483920" });
  if (path.startsWith("/people/log")) return Promise.resolve(demoLog);
  if (path === "/people") return Promise.resolve(demoPeople(isAdmin));
  if (path.startsWith("/people/")) return Promise.resolve({ ok: true });
  if (path.startsWith("/phoenix")) return Promise.resolve(demoPhoenix(path, state));
  if (path.startsWith("/salary")) return demoSalary(path, state, isAdmin);
  if (path.startsWith("/attendance/")) return Promise.resolve(demoAttendance(state, path));

  if (path.startsWith("/summary")) {
    if (state === "fresh") {
      return Promise.resolve<Summary>({
        ...own, plan: null, weakAreas: [], calls: { volume: { total: 0, connected: 0, talkSeconds: 0 }, analyzed: 0, avgScore: null },
      });
    }
    if (state === "partial") return Promise.resolve<Summary>({ ...own, calls: { ...own.calls, volume: null } });
    return Promise.resolve(isAdmin ? company : own);
  }
  if (state === "partial") return Promise.reject(new ApiError("amo_unavailable"));
  return Promise.resolve<Revenue>(
    state === "fresh"
      ? { wonCount: 0, wonAmount: 0, partialCount: 0, partialAmount: 0 }
      : isAdmin
        ? { wonCount: 31, wonAmount: 187_450_000, partialCount: 8, partialAmount: 21_600_000 }
        : { wonCount: 2, wonAmount: 6_800_000, partialCount: 1, partialAmount: 1_500_000 },
  );
}
