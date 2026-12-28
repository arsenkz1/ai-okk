import type { Response } from "express";

/** Codes the app turns into its own words; mirrored in webapp/src/api.ts. */
export type AppErrorCode =
  | "unauthorized"
  | "expired"
  | "disabled"
  | "not_linked"
  | "deactivated"
  | "not_found"
  | "forbidden"
  | "invalid"
  | "taken"
  | "in_use"
  | "no_deal"
  | "amo_unavailable"
  | "ai_unavailable"
  | "sheet_unavailable"
  | "busy"
  | "internal";

export function fail(res: Response, status: number, error: AppErrorCode): void {
  res.status(status).json({ error });
}
