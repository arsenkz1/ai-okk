import axios from "axios";
import { z } from "zod";

/**
 * The attendance spreadsheet's own API (a Google Apps Script). It answers 200
 * even to a refusal, and after a redirect, which axios follows. The key
 * travels in the query, so errors are only logged through `summarizeError`.
 */

export interface StaffSheetConfig {
  url: string;
  key: string;
}

/** Null until both variables are set. */
export function staffSheetConfig(env: NodeJS.ProcessEnv = process.env): StaffSheetConfig | null {
  const url = env.DAVOMAT_API_URL?.trim() ?? "";
  const key = env.DAVOMAT_API_KEY?.trim() ?? "";
  return url.startsWith("https://") && key ? { url, key } : null;
}

export class StaffSheetError extends Error {
  /** The API's own code, or BAD_RESPONSE when the answer is not its JSON. */
  constructor(readonly code: string) {
    super(`attendance spreadsheet answered ${code}`);
    this.name = "StaffSheetError";
  }
}

/** An idle script needs over 20 seconds to wake up. */
const TIMEOUT_MS = 50_000;

const answerSchema = z.union([
  z.object({ ok: z.literal(true), data: z.unknown().optional() }),
  z.object({ ok: z.literal(false), code: z.string().max(60) }),
]);

type Send = (request: { method: "GET" | "POST"; url: string; params: object; data?: object; timeout: number }) => Promise<{ data: unknown }>;

async function call(config: StaffSheetConfig, api: string, body: object | undefined, send: Send): Promise<unknown> {
  const { data } = await send({
    method: body ? "POST" : "GET", url: config.url, params: { api, key: config.key }, data: body, timeout: TIMEOUT_MS,
  });
  const answer = answerSchema.safeParse(data);
  if (!answer.success) throw new StaffSheetError("BAD_RESPONSE");
  if (!answer.data.ok) throw new StaffSheetError(answer.data.code);
  return answer.data.data;
}

/** Cells of a spreadsheet: a number may come where text is expected, an empty cell as "". */
const cell = z.union([z.string(), z.number()]).nullish().transform((value) => String(value ?? "").trim() || null);
const staffSchema = z.array(z.object({ id: cell, name: cell, phone: cell, role: cell, team: cell }));

export interface SheetPerson {
  id: string;
  name: string;
  phone: string | null;
  role: string | null;
  team: string | null;
}

/** Active employees only. */
export async function fetchStaff(config: StaffSheetConfig, send: Send = axios.request): Promise<SheetPerson[]> {
  const parsed = staffSchema.safeParse(await call(config, "xodimlar", undefined, send));
  if (!parsed.success) throw new StaffSheetError("BAD_RESPONSE");
  const people = parsed.data.flatMap(({ id, name, ...rest }) => (id && name ? [{ id, name, ...rest }] : []));
  // Nobody at all is a broken answer, not a company without employees.
  if (people.length === 0) throw new StaffSheetError("EMPTY_LIST");
  return [...new Map(people.map((person) => [person.id, person])).values()];
}

const TASHKENT_OFFSET_MS = 5 * 60 * 60_000;

export const sheetTime = (at: Date): string => `${new Date(at.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 19)}+05:00`;

export async function sendArrival(config: StaffSheetConfig, arrival: { phone: string; at: Date }, send: Send = axios.request): Promise<void> {
  await call(config, "keldi", { phone: arrival.phone, time: sheetTime(arrival.at) }, send);
}
