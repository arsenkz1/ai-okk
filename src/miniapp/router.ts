import path from "node:path";
import type TelegramBot from "node-telegram-bot-api";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { resolveAccess as resolveAccessFromDb, type Access } from "../bot/access";
import { isSalesManager } from "../bot/actions/salary";
import { getManagerFixedRate } from "../services/managerRate";
import { summarizeError } from "../services/errorSummary";
import { webAppEnabled, webAppEnabledFor } from "./config";
import { verifyInitData } from "./initData";
import { createAttendanceRoutes, type AttendanceStore } from "./attendanceRoutes";
import { loadCallReview, loadCalls, parseCallQuery } from "./calls";
import { fail } from "./errors";
import { launchAction } from "./launch";
import { buildProfile } from "./profile";
import { isPeriod, loadRevenue, loadSummary } from "./summary";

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
  attendanceStore?: AttendanceStore;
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
  env: process.env,
  now: () => new Date(),
  // The same place from src/ (dev) and dist/ (production).
  staticDir: path.join(__dirname, "../../dist/webapp"),
};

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

  /** The calculator itself runs in the app; only the stored rate is a secret of the server. */
  api.get("/salary", async (_req, res) => {
    const { access } = appContext(res);
    res.json({ rate: isSalesManager(access) ? await deps.getRate(access.manager!.id) : null });
  });

  api.use("/attendance", createAttendanceRoutes({ env: deps.env, now: deps.now, store: deps.attendanceStore }));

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
