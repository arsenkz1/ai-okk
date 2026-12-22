import { prisma } from "../config/database";
import { hasRole, type Access } from "../bot/access";
import { teamManagerIdsOf } from "../bot/handlers/performance";
import { getWeakAreas } from "../bot/reportText";
import { loadRevenueFromAmo, type RevenueFact, type RevenueTotals } from "../services/amoDailyFacts";
import { almatyMonthRange, loadManagerPerformance, type PerformanceRange } from "../services/performanceData";
import { aggregateTeamPerformance, planPercent } from "../services/performanceReport";
import { createTtlCache } from "./ttlCache";

/**
 * The numbers on the home screen. They come from the same builders as the bot
 * reports. Revenue is a separate read: it lists deals in amoCRM and may take
 * long, and the rest of the screen must not wait for it.
 */

export const PERIODS = ["day", "week", "month"] as const;
export type Period = (typeof PERIODS)[number];
export type Scope = "own" | "team" | "company";

export interface AppSummary {
  scope: Scope;
  calls: {
    /** Null when OnlinePBX could not be read: unknown, not zero. */
    volume: { total: number; connected: number; talkSeconds: number } | null;
    analyzed: number;
    avgScore: number | null;
  };
  plan: { target: number; achieved: number; percent: number } | null;
  /** Criteria scored 5 of 10 or lower, most frequent first. */
  weakAreas: Array<{ label: string; calls: number }>;
  month: number;
  /** Calendar days left in the plan month, today included. */
  daysLeft: number;
}

export interface AppRevenue {
  wonCount: number;
  wonAmount: number;
  partialCount: number;
  partialAmount: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Almaty is UTC+5 with no DST, as in almatyMonthRange. */
const ALMATY_OFFSET_MS = 5 * 60 * 60 * 1000;
const WEAK_AREAS_SHOWN = 3;

export function isPeriod(value: unknown): value is Period {
  return PERIODS.includes(value as Period);
}

/** The bot's own periods: today, the last seven days, the calendar month. */
export function periodRange(period: Period, now: Date): PerformanceRange {
  if (period === "month") return { from: almatyMonthRange(now).from, to: now };
  const today = Math.floor((now.getTime() + ALMATY_OFFSET_MS) / DAY_MS) * DAY_MS - ALMATY_OFFSET_MS;
  return { from: new Date(period === "week" ? today - 6 * DAY_MS : today), to: now };
}

export async function resolveScope(access: Access): Promise<{ scope: Scope; managerIds: number[] }> {
  if (hasRole(access, "admin", "rop")) {
    const sellers = await prisma.manager.findMany({
      where: { isActive: true, excludeFromReports: false },
      select: { id: true },
    });
    return { scope: "company", managerIds: sellers.map((seller) => seller.id) };
  }
  const manager = access.manager!;
  if (hasRole(access, "teamlead")) return { scope: "team", managerIds: await teamManagerIdsOf(manager.id, manager.teamId) };
  return { scope: "own", managerIds: [manager.id] };
}

export function topWeakAreas(criteria: readonly unknown[]): AppSummary["weakAreas"] {
  const counts = new Map<string, number>();
  for (const item of criteria) for (const label of getWeakAreas(item)) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts]
    .map(([label, calls]) => ({ label, calls }))
    .sort((left, right) => right.calls - left.calls)
    .slice(0, WEAK_AREAS_SHOWN);
}

async function buildSummary(access: Access, period: Period, now: Date): Promise<AppSummary> {
  const range = periodRange(period, now);
  const { scope, managerIds } = await resolveScope(access);
  const [performance, analyses] = await Promise.all([
    loadManagerPerformance({ managerIds, range, now }),
    prisma.callAnalysis.findMany({
      where: { call: { managerId: { in: managerIds }, startedAt: { gte: range.from, lt: range.to } } },
      select: { criteria: true },
    }),
  ]);
  const { calls, plan } = aggregateTeamPerformance("", "", [...performance.values()]);
  const monthEnd = almatyMonthRange(now).to;
  return {
    scope,
    calls: {
      volume: calls.volumeUnavailable
        ? null
        : { total: calls.total, connected: calls.connected, talkSeconds: calls.talkSeconds },
      analyzed: calls.analyzed,
      avgScore: calls.avgScore,
    },
    plan: plan && plan.target > 0 ? { ...plan, percent: planPercent(plan) ?? 0 } : null,
    weakAreas: topWeakAreas(analyses.map((analysis) => analysis.criteria)),
    month: new Date(now.getTime() + ALMATY_OFFSET_MS).getUTCMonth() + 1,
    daysLeft: Math.ceil((monthEnd.getTime() - now.getTime()) / DAY_MS),
  };
}

/** The scope's share of one company-wide amoCRM reading. */
export function revenueFor(scope: Scope, amoUserIds: readonly number[], fact: RevenueFact): AppRevenue {
  // The company total is amoCRM's own: it includes deals of unknown managers.
  const parts: RevenueTotals[] = scope === "company"
    ? [fact]
    : amoUserIds.flatMap((id) => fact.byResponsible.get(id) ?? []);
  const sum = (field: keyof AppRevenue): number => parts.reduce((total, part) => total + part[field], 0);
  return {
    wonCount: sum("wonCount"),
    wonAmount: sum("wonAmount"),
    partialCount: sum("partialCount"),
    partialAmount: sum("partialAmount"),
  };
}

const summaries = createTtlCache<AppSummary>(60_000);
const revenueFacts = createTtlCache<RevenueFact>(5 * 60_000);

/** Days in the key: at midnight "today" must not show yesterday's numbers. */
export const cacheKey = (period: Period, now: Date): string => `${period}:${periodRange("day", now).from.getTime()}`;

export function loadSummary(access: Access, period: Period, now: Date): Promise<AppSummary> {
  return summaries(`${access.telegramUserId}:${[...access.roles].join()}:${cacheKey(period, now)}`, () => buildSummary(access, period, now));
}

export const forgetSummaries = (): void => summaries.clear();

/** One reading serves everybody: a listing covers the whole company anyway. */
export const loadRevenueFact = (period: Period, now: Date): Promise<RevenueFact> => (
  revenueFacts(cacheKey(period, now), () => loadRevenueFromAmo(periodRange(period, now)))
);

/** Null when no manager in the scope is tied to an amoCRM user. */
export async function loadRevenue(access: Access, period: Period, now: Date): Promise<AppRevenue | null> {
  const { scope, managerIds } = await resolveScope(access);
  const managers = scope === "company" ? [] : await prisma.manager.findMany({
    where: { id: { in: managerIds }, amoUserId: { not: null } },
    select: { amoUserId: true },
  });
  if (scope !== "company" && managers.length === 0) return null;
  return revenueFor(scope, managers.map((manager) => manager.amoUserId!), await loadRevenueFact(period, now));
}
