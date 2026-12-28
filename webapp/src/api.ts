import { initData } from "./telegram";

export type Role = "admin" | "rop" | "teamlead" | "manager";

/** Mirrors `AppAction` in src/miniapp/profile.ts. */
export interface Action {
  id: string;
  arg?: string;
  label: string;
  hint: string | null;
  confirm: boolean;
  /** A screen of the app does the same. */
  inApp: boolean;
}

export interface Section {
  id: string;
  label: string;
  actions: Action[];
}

/** Mirrors `AppProfile` in src/miniapp/profile.ts. */
export interface Profile {
  name: string;
  role: Role;
  roles: Role[];
  /** The chief administrator, who may edit and delete everything. */
  owner: boolean;
  team: string | null;
  screens: AppScreen[];
  sections: Section[];
}

/** Mirrors `AppScreen` in src/miniapp/profile.ts. */
export type AppScreen = "calls" | "coach" | "rating" | "plans" | "attendance" | "team_attendance" | "salary" | "people" | "phoenix";

export type Period = "day" | "week" | "month";

/** Mirrors `AppSummary` in src/miniapp/summary.ts. */
export interface Summary {
  scope: "own" | "team" | "company";
  calls: {
    volume: { total: number; connected: number; talkSeconds: number } | null;
    analyzed: number;
    avgScore: number | null;
  };
  plan: { target: number; achieved: number; percent: number } | null;
  weakAreas: Array<{ label: string; calls: number }>;
  month: number;
  daysLeft: number;
}

/** Mirrors `AppRevenue` in src/miniapp/summary.ts. */
export interface Revenue {
  wonCount: number;
  wonAmount: number;
  partialCount: number;
  partialAmount: number;
}

/** Error codes of the server, plus the two only the client can see. */
export type ErrorCode =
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
  | "internal"
  | "network"
  | "outside_telegram";

export class ApiError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

/** The month of amoCRM deals can take a while to list. */
const REQUEST_TIMEOUT_MS = 60_000;

async function request<T>(path: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  if (import.meta.env.DEV) {
    const demo = new URLSearchParams(window.location.search).get("demo");
    if (demo) return (await import("./demo")).demoRequest(demo, path, body) as Promise<T>;
  }
  if (!initData) throw new ApiError("outside_telegram");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(`/api/app${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `tma ${initData}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
    if (response.ok) return (await response.json()) as T;
    const answer = (await response.json().catch(() => null)) as { error?: ErrorCode } | null;
    throw new ApiError(answer?.error ?? "internal");
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError("network");
  } finally {
    clearTimeout(timer);
  }
}

export const apiGet = <T,>(path: string): Promise<T> => request<T>(path);

export const apiPost = <T = unknown,>(path: string, body: unknown, timeoutMs?: number): Promise<T> => request<T>(path, body, timeoutMs);

export const runAction = ({ id, arg }: Pick<Action, "id" | "arg">): Promise<unknown> => request("/actions", { id, arg });
