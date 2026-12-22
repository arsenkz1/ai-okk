import express, { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Access } from "../bot/access";
import { CRITERIA_LABELS } from "../bot/reportText";
import { isSuperadmin } from "../services/administration";
import type { Actor } from "../services/adminChanges";
import { deleteCall, editCall } from "../services/callEditing";
import { summarizeError } from "../services/errorSummary";
import { fail } from "./errors";
import { forgetSummaries } from "./summary";
import { forgetRatings } from "./team";

/** `POST /api/app/calls/*`: the owner corrects or removes a call's review. */

const services = { editCall, deleteCall };
export type CallStore = typeof services;

export const MAX_DB_ID = 2_147_483_647;
const id = z.number().int().positive().max(MAX_DB_ID);
const lines = z.array(z.string().trim().min(1).max(1_000)).max(30);
const editBody = z.object({
  id,
  managerId: id.optional(),
  dealId: id.nullable().optional(),
  criteria: z.record(z.string().refine((key) => Object.keys(CRITERIA_LABELS).includes(key)), z.number().int().min(1).max(10)).optional(),
  summary: z.string().trim().max(5_000).optional(),
  strengths: lines.optional(),
  weaknesses: lines.optional(),
  advice: lines.optional(),
});

const accessOf = (res: Response): Access => res.locals.miniApp.access as Access;
const actorOf = (res: Response): Actor => ({ telegramUserId: accessOf(res).telegramUserId, source: "app" });

export const ownerOnly = (_req: Request, res: Response, next: NextFunction): void => (
  isSuperadmin(accessOf(res).telegramUserId) ? next() : fail(res, 403, "forbidden")
);

/** Every number on the other screens may depend on what was changed. */
export function forgetFigures(): void {
  forgetSummaries();
  forgetRatings();
}

export function createCallRoutes(store: CallStore = services): Router {
  const router = Router();
  router.use(express.json({ limit: "64kb" }));

  router.post("/update", ownerOnly, async (req, res) => {
    const parsed = editBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const { id: callId, ...changes } = parsed.data;
    let result: Awaited<ReturnType<typeof editCall>>;
    try {
      result = await store.editCall(callId, changes, actorOf(res));
    } catch (error) {
      // Only a new deal takes the request to amoCRM.
      if (!changes.dealId) throw error;
      console.error("[MiniApp] call was not edited, its deal could not be read:", summarizeError(error));
      return fail(res, 503, "amo_unavailable");
    }
    if (result === "missing") return fail(res, 404, "not_found");
    if (result === "no_deal") return fail(res, 404, "no_deal");
    forgetFigures();
    res.json({ ok: true });
  });

  router.post("/remove", ownerOnly, async (req, res) => {
    const parsed = z.object({ id }).safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    if (!(await store.deleteCall(parsed.data.id, actorOf(res)))) return fail(res, 404, "not_found");
    forgetFigures();
    res.json({ ok: true });
  });

  return router;
}
