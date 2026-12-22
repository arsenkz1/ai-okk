import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/**
 * Closes `/admin/*` to everyone without `Authorization: Bearer
 * <ADMIN_API_TOKEN>`. While the variable is unset the endpoints are off: the
 * server is reachable from the internet, so "no secret" must not mean "open".
 */
export function requireAdminToken(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const expected = env.ADMIN_API_TOKEN?.trim();
    const [scheme, given] = (req.get("authorization") ?? "").split(" ");
    if (!expected || scheme !== "Bearer" || !given || !timingSafeEqual(digest(given), digest(expected))) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    next();
  };
}
