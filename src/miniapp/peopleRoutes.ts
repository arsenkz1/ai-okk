import type TelegramBot from "node-telegram-bot-api";
import express, { Router, type Response } from "express";
import { z } from "zod";
import type { Access } from "../bot/access";
import { syncCommandMenuForTelegramUser } from "../bot/commandMenu";
import { refreshMainMenuForTelegramUser } from "../bot/keyboards/mainMenu";
import { isSuperadmin } from "../services/administration";
import * as administration from "../services/administration";
import { loadChanges, type Actor } from "../services/adminChanges";
import { summarizeError } from "../services/errorSummary";
import { MAX_PLAN_AMOUNT } from "../services/salesPlan";
import { forgetFigures, MAX_DB_ID, ownerOnly } from "./callRoutes";
import { fail } from "./errors";
import { canOpenPeople, loadPeople, rightsOf, telegramIdOf } from "./people";

/** `/api/app/people/*`: people, roles, teams, rates, access codes, administrators and the log of changes. */

const services = { ...administration, loadChanges, loadPeople, telegramIdOf };
export type PeopleStore = typeof services;

const LOG_MAX = 500;

const id = z.number().int().positive().max(MAX_DB_ID);
const name = z.string().trim().min(1).max(120);
const internalNumber = z.string().regex(/^\d{1,10}$/);
const personBody = z.object({
  id,
  role: z.enum(["MANAGER", "TEAMLEAD", "ROP"]).optional(),
  teamId: id.nullable().optional(),
  rate: z.number().int().positive().max(MAX_PLAN_AMOUNT).nullable().optional(),
  inReports: z.boolean().optional(),
  name: name.optional(),
  amoUserId: id.nullable().optional(),
  internalNumber: internalNumber.nullable().optional(),
  active: z.boolean().optional(),
  syncLocked: z.boolean().optional(),
});
const newPersonBody = z.object({ name, teamId: id.nullable(), amoUserId: id.nullable(), internalNumber: internalNumber.nullable() });
const teamBody = z.object({ id: id.nullable(), name, leadId: id.nullable(), memberIds: z.array(id).max(500) });
const targetBody = z.object({ id });
/** A Telegram id, or a person of ours who is linked. */
const newAdminBody = z.union([z.object({ telegramUserId: z.string().regex(/^[1-9]\d{4,15}$/) }), z.object({ managerId: id })]);
const adminBody = z.object({ telegramUserId: z.string().regex(/^\d{1,16}$/) });

const accessOf = (res: Response): Access => res.locals.miniApp.access as Access;
const actorOf = (res: Response): Actor => ({ telegramUserId: accessOf(res).telegramUserId, source: "app" });

/** Their buttons in the bot follow the new rights; nobody waits for Telegram. */
export function refreshBotMenus(bot: TelegramBot, telegramUserId: string | null): void {
  if (!telegramUserId) return;
  void (async () => {
    await syncCommandMenuForTelegramUser(bot, telegramUserId);
    await refreshMainMenuForTelegramUser(bot, telegramUserId);
  })().catch((error) => console.warn("[MiniApp] bot menu was not refreshed:", summarizeError(error)));
}

export function createPeopleRoutes(bot: TelegramBot, store: PeopleStore = services): Router {
  const refreshMenus = (telegramUserId: string | null): void => refreshBotMenus(bot, telegramUserId);
  const router = Router();
  router.use(express.json({ limit: "2kb" }));
  router.use((_req, res, next) => (canOpenPeople(accessOf(res)) ? next() : fail(res, 403, "forbidden")));

  router.get("/", async (_req, res) => {
    res.json(await store.loadPeople(accessOf(res)));
  });

  router.post("/update", async (req, res) => {
    const parsed = personBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const { id: managerId, role, teamId, rate, inReports, ...details } = parsed.data;
    const hasDetails = Object.values(details).some((value) => value !== undefined);
    const can = rightsOf(accessOf(res));
    if (((role !== undefined || teamId !== undefined) && !can.manage) || (rate !== undefined && !can.rates) || (inReports !== undefined && !can.reports)) {
      return fail(res, 403, "forbidden");
    }
    if ((hasDetails || rate === null) && !isSuperadmin(accessOf(res).telegramUserId)) return fail(res, 403, "forbidden");
    // Whom one may change is whom one is shown: a team lead's list is their team.
    const { people } = await store.loadPeople(accessOf(res));
    if (!people.some((person) => person.id === managerId)) return fail(res, 404, "not_found");

    const actor = actorOf(res);
    // First, as the only part that can be refused.
    if (hasDetails) {
      const result = await store.editPerson(managerId, details, actor);
      if (result !== "saved") return result === "taken" ? fail(res, 409, "taken") : fail(res, 404, "not_found");
    }
    // A new team lead gets their own team, whatever team was chosen.
    const isLead = role === "TEAMLEAD";
    if (isLead && !(await store.appointTeamLead(managerId, actor))) return fail(res, 404, "not_found");
    if (!(await store.changePerson(managerId, isLead ? { rate, inReports } : { role, teamId, rate, inReports }, actor))) {
      return fail(res, 404, "not_found");
    }
    if (role !== undefined || details.active !== undefined) refreshMenus(await store.telegramIdOf(managerId));
    forgetFigures();
    res.json({ ok: true });
  });

  // --- Administrators only ---

  router.use((_req, res, next) => (rightsOf(accessOf(res)).manage ? next() : fail(res, 403, "forbidden")));

  router.get("/log", async (req, res) => {
    const limit = Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > LOG_MAX) return fail(res, 400, "invalid");
    res.json(await store.loadChanges(limit));
  });

  /** The code is shown once, to the administrator who asked. */
  router.post("/code", async (req, res) => {
    const parsed = targetBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const result = await store.reissueCode({ id: parsed.data.id }, actorOf(res));
    if (!result) return fail(res, 404, "not_found");
    res.json({ code: result.code });
  });

  router.post("/teams/remove", async (req, res) => {
    const parsed = targetBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    if (!(await store.deleteTeam(parsed.data.id, actorOf(res)))) return fail(res, 404, "not_found");
    forgetFigures();
    res.json({ ok: true });
  });

  router.post("/admins", async (req, res) => {
    const parsed = newAdminBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const telegramUserId = "managerId" in parsed.data ? await store.telegramIdOf(parsed.data.managerId) : parsed.data.telegramUserId;
    if (!telegramUserId) return fail(res, 404, "not_found");
    await store.addAdmin(telegramUserId, actorOf(res));
    refreshMenus(telegramUserId);
    res.json({ ok: true });
  });

  router.post("/admins/remove", async (req, res) => {
    const parsed = adminBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const { telegramUserId } = parsed.data;
    const result = await store.removeAdmin(telegramUserId, actorOf(res));
    if (result === "superadmin") return fail(res, 403, "forbidden");
    if (result === "missing") return fail(res, 404, "not_found");
    refreshMenus(telegramUserId);
    res.json({ ok: true });
  });

  // --- The owner only ---

  router.post("/create", ownerOnly, async (req, res) => {
    const parsed = newPersonBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const result = await store.createPerson(parsed.data, actorOf(res));
    if (typeof result === "string") return result === "taken" ? fail(res, 409, "taken") : fail(res, 404, "not_found");
    forgetFigures();
    res.json({ id: result });
  });

  router.post("/remove", ownerOnly, async (req, res) => {
    const parsed = targetBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const telegramUserId = await store.telegramIdOf(parsed.data.id);
    const result = await store.deletePerson(parsed.data.id, actorOf(res));
    if (result !== "saved") return result === "in_use" ? fail(res, 409, "in_use") : fail(res, 404, "not_found");
    refreshMenus(telegramUserId);
    forgetFigures();
    res.json({ ok: true });
  });

  router.post("/teams/save", ownerOnly, async (req, res) => {
    const parsed = teamBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const result = await store.saveTeam(parsed.data, actorOf(res));
    if (!result) return fail(res, 404, "not_found");
    for (const managerId of result.changedRoles) refreshMenus(await store.telegramIdOf(managerId));
    forgetFigures();
    res.json({ ok: true });
  });

  return router;
}
