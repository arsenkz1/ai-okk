import type TelegramBot from "node-telegram-bot-api";
import express, { Router, type Response } from "express";
import { z } from "zod";
import type { Access } from "../bot/access";
import type { Actor } from "../services/adminChanges";
import { attendanceEnabled } from "../services/attendance";
import { summarizeError } from "../services/errorSummary";
import { deliverArrivalsSoon, loadDeliveries } from "../services/staffArrivals";
import { applyTeams, linkStaff, loadStaff, syncStaff } from "../services/staffDirectory";
import { staffSheetConfig } from "../services/staffSheet";
import { forgetFigures, MAX_DB_ID, ownerOnly } from "./callRoutes";
import { fail } from "./errors";
import { telegramIdOf } from "./people";
import { refreshBotMenus } from "./peopleRoutes";

/** `/api/app/staff/*`: the attendance spreadsheet, for the owner only. */

const services = { applyTeams, deliverArrivalsSoon, linkStaff, loadDeliveries, loadStaff, syncStaff, telegramIdOf };
export type StaffStore = typeof services;

const id = z.number().int().positive().max(MAX_DB_ID);
const unique = <T>(values: T[]): boolean => new Set(values).size === values.length;

const linksBody = z.object({
  links: z.array(z.object({ staffId: z.string().min(1).max(100), managerId: id.nullable() })).min(1).max(500)
    .refine((links) => unique(links.map((link) => link.staffId)) && unique(links.flatMap((link) => link.managerId ?? []))),
});
const teamsBody = z.object({
  teams: z.array(z.object({ name: z.string().trim().min(1).max(120), leadId: id.nullable() })).min(1).max(100)
    // Nobody leads two teams.
    .refine((teams) => unique(teams.map((team) => team.name.toLowerCase())) && unique(teams.flatMap((team) => team.leadId ?? []))),
});

const actorOf = (res: Response): Actor => ({ telegramUserId: (res.locals.miniApp.access as Access).telegramUserId, source: "app" });

export function createStaffRoutes(bot: TelegramBot, options: { env: NodeJS.ProcessEnv; now: () => Date; store?: StaffStore }): Router {
  const { env, now, store = services } = options;
  const router = Router();
  router.use(ownerOnly, express.json({ limit: "64kb" }));

  router.get("/", async (_req, res) => {
    const configured = staffSheetConfig(env) !== null;
    const [overview, deliveries] = await Promise.all([store.loadStaff(), store.loadDeliveries(now())]);
    res.json({ configured, attendance: attendanceEnabled(env), ...overview, deliveries });
  });

  router.post("/refresh", async (_req, res) => {
    const config = staffSheetConfig(env);
    if (!config) return fail(res, 404, "not_found");
    try {
      await store.syncStaff(config);
    } catch (error) {
      console.error("[StaffSheet] list was not refreshed:", summarizeError(error));
      return fail(res, 503, "sheet_unavailable");
    }
    store.deliverArrivalsSoon(true);
    res.json({ ok: true });
  });

  router.post("/link", async (req, res) => {
    const parsed = linksBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    if (!(await store.linkStaff(parsed.data.links, actorOf(res)))) return fail(res, 404, "not_found");
    // Today's arrival may have been waiting for exactly this.
    store.deliverArrivalsSoon(true);
    res.json({ ok: true });
  });

  router.post("/teams", async (req, res) => {
    const parsed = teamsBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const result = await store.applyTeams(parsed.data.teams, actorOf(res));
    if (!result) return fail(res, 404, "not_found");
    for (const managerId of result.changedRoles) refreshBotMenus(bot, await store.telegramIdOf(managerId));
    forgetFigures();
    res.json({ teams: result.teams, moved: result.moved });
  });

  return router;
}
