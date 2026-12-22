import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Proof of who opened the Mini App.
 *
 * Telegram signs the launch data with a key derived from the bot token, so a
 * valid signature is the only thing that makes the user id trustworthy.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */

/** The launch data never refreshes while the app stays open; a day is enough. */
export const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;
const CLOCK_SKEW_SECONDS = 5 * 60;
const MAX_INIT_DATA_LENGTH = 8_192;

export type InitDataResult =
  | { ok: true; telegramUserId: string; firstName: string }
  | { ok: false; reason: "invalid" | "expired" };

const INVALID: InitDataResult = { ok: false, reason: "invalid" };

export function verifyInitData(raw: string, botToken: string, now: Date = new Date()): InitDataResult {
  if (!raw || !botToken || raw.length > MAX_INIT_DATA_LENGTH) return INVALID;

  const entries = [...new URLSearchParams(raw).entries()];
  const fields = new Map(entries);
  // A repeated key could be signed as one value and read as another.
  if (fields.size !== entries.length) return INVALID;

  const hash = fields.get("hash") ?? "";
  if (!/^[0-9a-f]{64}$/.test(hash)) return INVALID;
  const checkString = entries
    .filter(([key]) => key !== "hash")
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(checkString).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) return INVALID;

  const authDate = Number(fields.get("auth_date"));
  if (!Number.isInteger(authDate) || authDate <= 0) return INVALID;
  const age = Math.floor(now.getTime() / 1000) - authDate;
  if (age < -CLOCK_SKEW_SECONDS) return INVALID;
  if (age > INIT_DATA_MAX_AGE_SECONDS) return { ok: false, reason: "expired" };

  try {
    const user = JSON.parse(fields.get("user") ?? "") as { id?: unknown; first_name?: unknown } | null;
    if (!user || !Number.isSafeInteger(user.id) || (user.id as number) <= 0) return INVALID;
    return {
      ok: true,
      telegramUserId: String(user.id),
      firstName: typeof user.first_name === "string" ? user.first_name : "",
    };
  } catch {
    return INVALID;
  }
}
