import express, { Router, type Response } from "express";
import { z } from "zod";
import { hasRole, type Access } from "../bot/access";
import { namesByTelegramId, type Actor } from "../services/adminChanges";
import { diagnoseLead, loadLeadDiagnosisInput, type LeadDiagnosisInput, type LeadDiagnosisKind } from "../services/inactivityLeadDiagnosis";
import { effectiveDailyLimit, getInactivityMovementSwitch, type InactivityMovementSwitchState } from "../services/inactivityMovementSwitch";
import { findInactivityBlock, loadInactivityStatus, type InactivityBlock, type InactivityStatusSnapshot } from "../services/inactivityStatus";
import { createLeadInactivityAmoClient } from "../services/leadInactivityAmoClient";
import { MAX_DAILY_LEAD_INACTIVITY_MOVEMENT_LIMIT } from "../services/leadInactivityDailyCap";
import { setPhoenixLimit, switchPhoenix, switchPhoenixCap } from "../services/phoenixControl";
import { phoenixSourceName } from "../services/phoenixMovementStats";
import { fail } from "./errors";

/** `/api/app/phoenix/*`: moves of idle deals, for the same people as /inactivity_*. */

export interface AppPhoenix {
  on: boolean;
  changedBy: string | null;
  changedAt: string | null;
  /** Null when there is no cap. */
  limit: number | null;
  /** What switching the cap on would apply. */
  limitValue: number;
  maxLimit: number;
  /** Switching moves on also lifts a cap nobody set by hand. */
  startLiftsLimit: boolean;
  /** Moved in the current day, 14:00 to 14:00. */
  used: number;
  watching: number;
  dueNow: number;
  moved24h: number;
  failed24h: number;
  uncertain: number;
  block: InactivityBlock | null;
}

export interface AppLeadCheck {
  leadId: number;
  kind: LeadDiagnosisKind;
  /** Null when amoCRM did not give the deal. */
  pipeline: string | null;
  idleDays: number | null;
  /** When the worker takes it, or should have. */
  dueAt: string | null;
  url: string | null;
}

export function toAppPhoenix(status: InactivityStatusSnapshot, state: InactivityMovementSwitchState, changedBy: string | null): AppPhoenix {
  return {
    on: !state.paused,
    changedBy,
    changedAt: state.changedAt?.toISOString() ?? null,
    limit: state.dailyCapDisabled ? null : status.dailyLimit ?? effectiveDailyLimit(state),
    limitValue: effectiveDailyLimit(state),
    maxLimit: MAX_DAILY_LEAD_INACTIVITY_MOVEMENT_LIMIT,
    startLiftsLimit: state.paused && !state.dailyCapDisabled && !state.dailyCapExplicit,
    used: status.dailyUsed,
    watching: status.watchesByState.watching ?? 0,
    dueNow: status.dueNow,
    moved24h: status.auditsLast24h.confirmed ?? 0,
    failed24h: status.auditsLast24h.failed ?? 0,
    uncertain: status.watchesByState.uncertain ?? 0,
    block: findInactivityBlock(status),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function toAppLeadCheck(input: LeadDiagnosisInput, baseUrl: string): AppLeadCheck {
  const { leadId, lead, watch, now } = input;
  return {
    leadId,
    kind: diagnoseLead(input).kind,
    pipeline: lead && phoenixSourceName(lead.pipelineId),
    idleDays: lead && Math.floor((now.getTime() - lead.updatedAt.getTime()) / DAY_MS),
    dueAt: watch?.state === "watching" ? watch.dueAt.toISOString() : null,
    url: lead && `${baseUrl.replace(/\/+$/, "")}/leads/detail/${leadId}`,
  };
}

const services = {
  loadStatus: loadInactivityStatus,
  loadSwitch: getInactivityMovementSwitch,
  loadNames: namesByTelegramId,
  switchPhoenix,
  switchPhoenixCap,
  setPhoenixLimit,
  /** Null when amoCRM is not configured. */
  async checkLead(leadId: number, env: NodeJS.ProcessEnv): Promise<AppLeadCheck | null> {
    const baseUrl = env.AMOCRM_BASE_URL?.trim();
    const accessToken = env.AMOCRM_ACCESS_TOKEN?.trim();
    if (!baseUrl || !accessToken) return null;
    const amo = createLeadInactivityAmoClient({ baseUrl, accessToken });
    return toAppLeadCheck(await loadLeadDiagnosisInput(leadId, { readLead: (id) => amo.readLead(id) }), baseUrl);
  },
};
export type PhoenixStore = typeof services;

const switchBody = z.object({ on: z.boolean() });
const limitBody = z.union([
  z.object({ limit: z.number().int().min(1).max(MAX_DAILY_LEAD_INACTIVITY_MOVEMENT_LIMIT) }).strict(),
  z.object({ on: z.boolean() }).strict(),
]);

const accessOf = (res: Response): Access => res.locals.miniApp.access as Access;
const actorOf = (res: Response): Actor => ({ telegramUserId: accessOf(res).telegramUserId, source: "app" });

export const canRunPhoenix = (access: Access): boolean => hasRole(access, "admin", "rop");

export function createPhoenixRoutes(options: { env: NodeJS.ProcessEnv; store?: PhoenixStore }): Router {
  const { env, store = services } = options;
  const router = Router();
  router.use(express.json({ limit: "1kb" }));
  router.use((_req, res, next) => (canRunPhoenix(accessOf(res)) ? next() : fail(res, 403, "forbidden")));

  router.get("/", async (_req, res) => {
    const [status, state] = await Promise.all([store.loadStatus(), store.loadSwitch()]);
    const names = state.changedBy ? await store.loadNames([state.changedBy]) : null;
    res.json(toAppPhoenix(status, state, state.changedBy && (names?.get(state.changedBy) ?? `ID ${state.changedBy}`)));
  });

  router.post("/switch", async (req, res) => {
    const parsed = switchBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    await store.switchPhoenix(parsed.data.on, actorOf(res));
    res.json({ ok: true });
  });

  router.post("/limit", async (req, res) => {
    const parsed = limitBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    if ("limit" in parsed.data) await store.setPhoenixLimit(parsed.data.limit, actorOf(res));
    else await store.switchPhoenixCap(parsed.data.on, actorOf(res));
    res.json({ ok: true });
  });

  router.get("/lead/:id", async (req, res) => {
    if (!/^\d{4,12}$/.test(req.params.id)) return fail(res, 400, "invalid");
    const check = await store.checkLead(Number(req.params.id), env);
    if (!check) return fail(res, 503, "amo_unavailable");
    res.json(check);
  });

  return router;
}
