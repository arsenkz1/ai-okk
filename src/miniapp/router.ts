import path from "node:path";
import type TelegramBot from "node-telegram-bot-api";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { hasRole, resolveAccess as resolveAccessFromDb, type Access } from "../bot/access";
import { isSalesManager } from "../bot/actions/salary";
import { attendanceEnabled } from "../services/attendance";
import * as defaultAttendanceStore from "../services/attendanceStore";
import { isSuperadmin } from "../services/administration";
import type { recordChange } from "../services/adminChanges";
import { getManagerFixedRate } from "../services/managerRate";
import { summarizeError } from "../services/errorSummary";
import { formatPlanMonth, MAX_PLAN_AMOUNT, parsePlanMonth } from "../services/salesPlan";
import { webAppEnabled, webAppEnabledFor } from "./config";
import { verifyInitData } from "./initData";
import { createAttendanceRoutes, type AttendanceStore } from "./attendanceRoutes";
import { createStaffRoutes, type StaffStore } from "./staffRoutes";
import { loadCallReview, loadCalls, parseCallQuery } from "./calls";
import { createCallRoutes, type CallStore } from "./callRoutes";
import { createCoachRoutes, type CoachStore } from "./coachRoutes";
import { fail } from "./errors";
import { launchAction } from "./launch";
import { isPayMonth, loadPaySales, loadPayWeeks } from "./pay";
import { createPeopleRoutes, type PeopleStore } from "./peopleRoutes";
import { createPhoenixRoutes, type PhoenixStore } from "./phoenixRoutes";
import { loadPlans, savePlan } from "./plans";
import { buildProfile, canManagePlans } from "./profile";
import { isPeriod, loadRevenue, loadSummary, type Period } from "./summary";
import { loadMemberCriteria, loadRating, loadRatingRevenue } from "./team";

/**
 * HTTP side of the Mini App: static files under `/app/`, data under
 * `/api/app/*`. Every API call carries Telegram's signed launch data in
 * `Authorization: tma <initData>`; there is no session to steal or expire
 * separately, and a revoked role applies on the very next request.
 */

export interface AppRequestContext {
  access: Access;
  firstName: string;
}

export interface MiniAppDependencies {
  resolveAccess: (telegramUserId: string) => Promise<Access>;
  loadSummary: typeof loadSummary;
  loadRevenue: typeof loadRevenue;
  loadCalls: typeof loadCalls;
  loadCallReview: typeof loadCallReview;
  getRate: typeof getManagerFixedRate;
  loadPayWeeks: typeof loadPayWeeks;
  loadPaySales: typeof loadPaySales;
  loadRating: typeof loadRating;
  loadRatingRevenue: typeof loadRatingRevenue;
  loadMemberCriteria: typeof loadMemberCriteria;
  loadPlans: typeof loadPlans;
  savePlan: typeof savePlan;
  attendanceStore?: AttendanceStore;
  recordChange?: typeof recordChange;
  callStore?: CallStore;
  coachStore?: CoachStore;
  peopleStore?: PeopleStore;
  phoenixStore?: PhoenixStore;
  staffStore?: StaffStore;
  env: NodeJS.ProcessEnv;
  now: () => Date;
  staticDir: string;
}

const defaultDependencies: MiniAppDependencies = {
  resolveAccess: resolveAccessFromDb,
  loadSummary,
  loadRevenue,
  loadCalls,
  loadCallReview,
  getRate: getManagerFixedRate,
  loadPayWeeks,
  loadPaySales,
  loadRating,
  loadRatingRevenue,
  loadMemberCriteria,
  loadPlans,
  savePlan,
  env: process.env,
  now: () => new Date(),
  // The same place from src/ (dev) and dist/ (production).
  staticDir: path.join(__dirname, "../../dist/webapp"),
};

const planBody = z.object({
  managerId: z.number().int().positive(),
  month: z.string(),
  /** Null removes the plan; the owner only. */
  amountTarget: z.number().int().positive().max(MAX_PLAN_AMOUNT).nullable(),
});

/** Set by the auth middleware; only handlers behind it may call this. */
export function appContext(res: Response): AppRequestContext {
  return res.locals.miniApp as AppRequestContext;
}

export function createMiniAppRouter(bot: TelegramBot, overrides: Partial<MiniAppDependencies> = {}): Router {
  const deps = { ...defaultDependencies, ...overrides };
  const router = Router();

  const api = Router();
  api.use(async (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "no-store");
    if (!webAppEnabled(deps.env)) return fail(res, 403, "disabled");

    const [scheme, initData] = (req.get("authorization") ?? "").split(/\s+(.*)/s);
    const verified = scheme === "tma"
      ? verifyInitData(initData ?? "", deps.env.TELEGRAM_BOT_TOKEN ?? "", deps.now())
      : { ok: false as const, reason: "invalid" as const };
    if (!verified.ok) return fail(res, 401, verified.reason === "expired" ? "expired" : "unauthorized");

    const access = await deps.resolveAccess(verified.telegramUserId);
    if (access.roles.size === 0) return fail(res, 403, access.manager ? "deactivated" : "not_linked");
    if (!webAppEnabledFor(access, deps.env)) return fail(res, 403, "disabled");

    res.locals.miniApp = { access, firstName: verified.firstName } satisfies AppRequestContext;
    next();
  });

  api.get("/me", (_req, res) => {
    const { access, firstName } = appContext(res);
    res.json(buildProfile(access, firstName));
  });

  api.get("/summary", async (req, res) => {
    const { period } = req.query;
    if (!isPeriod(period)) return fail(res, 404, "not_found");
    res.json(await deps.loadSummary(appContext(res).access, period, deps.now()));
  });

  api.get("/revenue", async (req, res) => {
    const { period } = req.query;
    if (!isPeriod(period)) return fail(res, 404, "not_found");
    try {
      res.json(await deps.loadRevenue(appContext(res).access, period, deps.now()));
    } catch (error) {
      console.error("[MiniApp] amoCRM revenue unavailable:", summarizeError(error));
      fail(res, 503, "amo_unavailable");
    }
  });

  api.get("/calls", async (req, res) => {
    const { period } = req.query;
    if (!isPeriod(period)) return fail(res, 404, "not_found");
    res.json(await deps.loadCalls(appContext(res).access, parseCallQuery(req.query, period), deps.now()));
  });

  api.get("/calls/:id", async (req, res) => {
    const review = /^\d{1,9}$/.test(req.params.id) ? await deps.loadCallReview(appContext(res).access, Number(req.params.id)) : null;
    if (!review) return fail(res, 404, "not_found");
    res.json(review);
  });

  /** The pay is computed in the app from these. For anyone else the calculator is a plain simulator. */
  api.get("/salary", async (req, res) => {
    const { access } = appContext(res);
    const { month } = req.query;
    if (!isPayMonth(month)) return fail(res, 404, "not_found");
    if (!isSalesManager(access)) return void res.json({ rate: null, weeks: [] });
    const { id } = access.manager!;
    const store = attendanceEnabled(deps.env) ? deps.attendanceStore ?? defaultAttendanceStore : null;
    const [rate, weeks] = await Promise.all([deps.getRate(id), deps.loadPayWeeks(id, month, deps.now(), store)]);
    res.json({ rate, weeks });
  });

  api.get("/salary/sales", async (req, res) => {
    const { access } = appContext(res);
    const { month } = req.query;
    if (!isPayMonth(month)) return fail(res, 404, "not_found");
    if (!isSalesManager(access)) return void res.json(null);
    try {
      res.json(await deps.loadPaySales(access.manager!, month, deps.now()));
    } catch (error) {
      console.error("[MiniApp] amoCRM sales unavailable:", summarizeError(error));
      fail(res, 503, "amo_unavailable");
    }
  });

  // --- Managers and teams ---

  const rating = Router();
  rating.use((req, res, next) => {
    if (!hasRole(appContext(res).access, "admin", "rop", "teamlead")) return fail(res, 403, "forbidden");
    return isPeriod(req.query.period) ? next() : fail(res, 404, "not_found");
  });
  const periodOf = (req: Request): Period => req.query.period as Period;

  rating.get("/", async (req, res) => {
    res.json(await deps.loadRating(appContext(res).access, periodOf(req), deps.now()));
  });

  rating.get("/revenue", async (req, res) => {
    try {
      res.json(await deps.loadRatingRevenue(appContext(res).access, periodOf(req), deps.now()));
    } catch (error) {
      console.error("[MiniApp] amoCRM revenue unavailable:", summarizeError(error));
      fail(res, 503, "amo_unavailable");
    }
  });

  rating.get("/:id", async (req, res) => {
    const criteria = /^\d{1,9}$/.test(req.params.id)
      ? await deps.loadMemberCriteria(appContext(res).access, Number(req.params.id), periodOf(req), deps.now())
      : null;
    if (!criteria) return fail(res, 404, "not_found");
    res.json(criteria);
  });
  api.use("/rating", rating);

  // --- Plans ---

  api.get("/plans", async (req, res) => {
    const { access } = appContext(res);
    if (!canManagePlans(access)) return fail(res, 403, "forbidden");
    const month = parsePlanMonth(String(req.query.month ?? ""));
    if (!month) return fail(res, 400, "invalid");
    res.json(await deps.loadPlans(access, month));
  });

  api.post("/plans", express.json({ limit: "1kb" }), async (req, res) => {
    const { access } = appContext(res);
    if (!canManagePlans(access)) return fail(res, 403, "forbidden");
    const parsed = planBody.safeParse(req.body);
    const month = parsed.success ? parsePlanMonth(parsed.data.month) : null;
    if (!parsed.success || !month) return fail(res, 400, "invalid");
    const { managerId, amountTarget } = parsed.data;
    if (amountTarget === null && !isSuperadmin(access.telegramUserId)) return fail(res, 403, "forbidden");
    if (!(await deps.savePlan(access, { managerId, month, amountTarget }))) return fail(res, 404, "not_found");
    console.log(`[MiniApp] plan of manager ${managerId} for ${formatPlanMonth(month)} ${amountTarget === null ? "removed" : "set"} by ${access.telegramUserId}`);
    res.json({ ok: true });
  });

  api.use("/calls", createCallRoutes(deps.callStore));
  api.use("/attendance", createAttendanceRoutes({ env: deps.env, now: deps.now, store: deps.attendanceStore, record: deps.recordChange }));
  api.use("/coach", createCoachRoutes({ now: deps.now, store: deps.coachStore }));
  api.use("/people", createPeopleRoutes(bot, deps.peopleStore));
  api.use("/staff", createStaffRoutes(bot, { env: deps.env, now: deps.now, store: deps.staffStore }));
  api.use("/phoenix", createPhoenixRoutes({ env: deps.env, store: deps.phoenixStore }));

  api.post("/actions", express.json({ limit: "1kb" }), (req, res) => {
    const { access, firstName } = appContext(res);
    const { id, arg } = (req.body ?? {}) as { id?: unknown; arg?: unknown };
    // Only what the profile offered: that list already follows the role.
    const action = buildProfile(access, firstName).sections
      .flatMap((section) => section.actions)
      .find((candidate) => candidate.id === id && candidate.arg === arg);
    if (!action) return fail(res, 404, "not_found");
    // The result arrives in the chat and may take a minute; do not wait.
    launchAction(bot, access, action.id, action.arg);
    res.status(202).json({ ok: true });
  });

  api.use((_req, res) => fail(res, 404, "not_found"));
  api.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    console.error(`[MiniApp] ${req.method} ${req.path} failed:`, summarizeError(error));
    fail(res, 500, "internal");
  });
  router.use("/api/app", api);

  router.use("/app", (_req, res, next) => {
    res.set({
      // Telegram Web shows Mini Apps in a frame; nobody else may.
      "Content-Security-Policy": [
        "default-src 'self'",
        "script-src 'self' https://telegram.org",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors https://web.telegram.org https://*.telegram.org",
      ].join("; "),
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    next();
  }, express.static(deps.staticDir, {
    setHeaders(res, filePath) {
      // Vite puts a content hash into asset names; the page itself must be
      // re-read, or a deploy would leave people on the old build.
      const hashed = path.basename(path.dirname(filePath)) === "assets";
      res.setHeader("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "no-cache");
    },
  }));

  return router;
}
