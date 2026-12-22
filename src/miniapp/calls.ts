import { prisma } from "../config/database";
import type { Access } from "../bot/access";
import { CRITERIA_LABELS, getWeakAreas } from "../bot/reportText";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { periodRange, resolveScope, type Period, type Scope } from "./summary";

/** Analysed calls: the list and one call's review. Only within the caller's scope. */

export const CALLS_PAGE = 30;
const MAX_CALLS = 300;

export interface CallRow {
  id: number;
  startedAt: string;
  durationSeconds: number;
  direction: string;
  score: number | null;
  manager: string | null;
  deal: string | null;
}

export interface CallList {
  scope: Scope;
  /** For the filter; empty when the list is the caller's own. */
  managers: Array<{ id: number; name: string }>;
  calls: CallRow[];
  hasMore: boolean;
}

export interface CallReview extends CallRow {
  managerId: number | null;
  dealId: number | null;
  dealUrl: string | null;
  summary: string | null;
  criteria: Array<{ key: string; label: string; score: number; low: boolean }>;
  strengths: string[];
  weaknesses: string[];
  advice: string[];
}

export interface CallQuery {
  period: Period;
  managerId: number | null;
  /** Lowest score first instead of newest first. */
  worstFirst: boolean;
  limit: number;
}

const wholeNumber = (value: unknown): number | null => (typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : null);

export function parseCallQuery(query: Record<string, unknown>, period: Period): CallQuery {
  return {
    period,
    managerId: wholeNumber(query.managerId),
    worstFirst: query.sort === "score",
    limit: Math.min(Math.max(wholeNumber(query.limit) ?? CALLS_PAGE, 1), MAX_CALLS),
  };
}

const rowSelect = {
  id: true,
  startedAt: true,
  durationSeconds: true,
  direction: true,
  dealId: true,
  manager: { select: { name: true } },
  deal: { select: { name: true } },
} as const;

interface StoredRow {
  id: number;
  startedAt: Date;
  durationSeconds: number;
  direction: string;
  dealId: number | null;
  manager: { name: string } | null;
  deal: { name: string | null } | null;
}

function toRow(call: StoredRow, score: number | null | undefined): CallRow {
  return {
    id: call.id,
    startedAt: call.startedAt.toISOString(),
    durationSeconds: call.durationSeconds,
    direction: call.direction,
    score: typeof score === "number" ? Math.round(score) : null,
    manager: call.manager ? formatManagerDisplayName(call.manager.name) : null,
    deal: call.deal?.name?.trim() || (call.dealId ? `#${call.dealId}` : null),
  };
}

export async function loadCalls(access: Access, query: CallQuery, now: Date): Promise<CallList> {
  const { scope, managerIds } = await resolveScope(access);
  // A manager outside the scope matches nothing rather than everything.
  const wanted = query.managerId === null ? managerIds : managerIds.filter((id) => id === query.managerId);
  const range = periodRange(query.period, now);
  const [managers, rows] = await Promise.all([
    scope === "own" ? [] : prisma.manager.findMany({
      where: { id: { in: managerIds } }, orderBy: { name: "asc" }, select: { id: true, name: true },
    }),
    prisma.call.findMany({
      where: { managerId: { in: wanted }, startedAt: { gte: range.from, lt: range.to }, analysis: { overallScore: { not: null } } },
      select: { ...rowSelect, analysis: { select: { overallScore: true } } },
      orderBy: query.worstFirst ? [{ analysis: { overallScore: "asc" } }, { startedAt: "desc" }] : { startedAt: "desc" },
      take: query.limit + 1,
    }),
  ]);
  return {
    scope,
    managers: managers.map(({ id, name }) => ({ id, name: formatManagerDisplayName(name) })),
    calls: rows.slice(0, query.limit).map((row) => toRow(row, row.analysis?.overallScore)),
    hasMore: rows.length > query.limit && query.limit < MAX_CALLS,
  };
}

const texts = (value: unknown): string[] => (
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : []
);

/** Scores in the order a conversation goes, as the analysis defines them. */
export function reviewCriteria(criteria: unknown): CallReview["criteria"] {
  if (!criteria || typeof criteria !== "object") return [];
  const scores = criteria as Record<string, unknown>;
  const low = new Set(getWeakAreas(criteria));
  return Object.entries(CRITERIA_LABELS).flatMap(([key, label]) => {
    const score = scores[key];
    return typeof score === "number" ? [{ key, label, score, low: low.has(label) }] : [];
  });
}

/** Null for a missing call and for somebody else's alike. */
export async function loadCallReview(access: Access, callId: number): Promise<CallReview | null> {
  const { managerIds } = await resolveScope(access);
  const call = await prisma.call.findFirst({
    where: { id: callId, managerId: { in: managerIds } },
    select: { ...rowSelect, managerId: true, analysis: true },
  });
  if (!call?.analysis) return null;
  const { analysis } = call;
  const baseUrl = process.env.AMOCRM_BASE_URL?.trim().replace(/\/+$/, "");
  return {
    ...toRow(call, analysis.overallScore),
    managerId: call.managerId,
    dealId: call.dealId,
    dealUrl: call.dealId && baseUrl?.startsWith("https://") ? `${baseUrl}/leads/detail/${call.dealId}` : null,
    summary: analysis.summary?.trim() || null,
    criteria: reviewCriteria(analysis.criteria),
    strengths: texts(analysis.strengths),
    weaknesses: texts(analysis.weaknesses),
    advice: texts((analysis.recommendations as { manager?: unknown } | null)?.manager),
  };
}
