import { prisma } from "../config/database";
import type { Access } from "../bot/access";
import { CRITERIA_LABELS } from "../bot/reportText";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { loadManagerPerformance } from "../services/performanceData";
import { aggregateTeamPerformance, planPercent, type ManagerPerformance } from "../services/performanceReport";
import { cacheKey, loadRevenueFact, periodRange, resolveScope, topWeakAreas, type Period, type Scope } from "./summary";
import { createTtlCache } from "./ttlCache";

/**
 * Managers and teams side by side, and one manager's criteria. The numbers
 * and the scope are those of the home screen, so the parts add up to it.
 */

export interface AppFigures {
  /** Null when OnlinePBX could not be read: unknown, not zero. */
  calls: { total: number; connected: number; talkSeconds: number } | null;
  analyzed: number;
  avgScore: number | null;
  /** Of the calendar month, whatever the period. */
  plan: { target: number; achieved: number; percent: number } | null;
}

export interface AppMember extends AppFigures {
  id: number;
  name: string;
  teamId: number | null;
}

export interface AppTeam extends AppFigures {
  id: number;
  name: string;
  lead: string | null;
  members: number;
  weakAreas: Array<{ label: string; calls: number }>;
}

export interface AppRating {
  scope: Scope;
  members: AppMember[];
  teams: AppTeam[];
}

function figures(items: readonly ManagerPerformance[]): AppFigures {
  const { calls, plan } = aggregateTeamPerformance("", "", items);
  return {
    calls: calls.volumeUnavailable ? null : { total: calls.total, connected: calls.connected, talkSeconds: calls.talkSeconds },
    analyzed: calls.analyzed,
    avgScore: calls.avgScore,
    plan: plan && plan.target > 0 ? { ...plan, percent: planPercent(plan) ?? 0 } : null,
  };
}

export interface RatingInput {
  scope: Scope;
  managers: ReadonlyArray<{ id: number; name: string; teamId: number | null }>;
  teams: ReadonlyArray<{ id: number; name: string; teamLeadId: number | null }>;
  leads: ReadonlyMap<number, string>;
  performance: ReadonlyMap<number, ManagerPerformance>;
  analyses: ReadonlyArray<{ managerId: number | null; criteria: unknown }>;
}

export function buildRating({ scope, managers, teams, leads, performance, analyses }: RatingInput): AppRating {
  const known = managers.flatMap((manager) => {
    const item = performance.get(manager.id);
    return item ? [{ ...manager, item }] : [];
  });
  return {
    scope,
    members: known.map(({ id, name, teamId, item }) => ({ id, name: formatManagerDisplayName(name), teamId, ...figures([item]) })),
    teams: teams.map((team) => {
      const members = known.filter((manager) => manager.teamId === team.id);
      const ids = new Set(members.map((manager) => manager.id));
      const lead = team.teamLeadId === null ? undefined : leads.get(team.teamLeadId);
      return {
        id: team.id,
        name: team.name,
        lead: lead ? formatManagerDisplayName(lead) : null,
        members: members.length,
        ...figures(members.map((manager) => manager.item)),
        weakAreas: topWeakAreas(analyses.filter((row) => row.managerId !== null && ids.has(row.managerId)).map((row) => row.criteria)),
      };
    }),
  };
}

async function readRating(access: Access, period: Period, now: Date): Promise<AppRating> {
  const range = periodRange(period, now);
  const { scope, managerIds } = await resolveScope(access);
  const [managers, performance, analyses] = await Promise.all([
    prisma.manager.findMany({
      where: { id: { in: managerIds } }, orderBy: { name: "asc" }, select: { id: true, name: true, teamId: true },
    }),
    loadManagerPerformance({ managerIds, range, now }),
    prisma.callAnalysis.findMany({
      where: { call: { managerId: { in: managerIds }, startedAt: { gte: range.from, lt: range.to } } },
      select: { criteria: true, call: { select: { managerId: true } } },
    }),
  ]);
  const teamIds = [...new Set(managers.flatMap((manager) => manager.teamId ?? []))];
  const teams = await prisma.team.findMany({
    where: { id: { in: teamIds } }, orderBy: { name: "asc" }, select: { id: true, name: true, teamLeadId: true },
  });
  const leads = await prisma.manager.findMany({
    where: { id: { in: teams.flatMap((team) => team.teamLeadId ?? []) } }, select: { id: true, name: true },
  });
  return buildRating({
    scope,
    managers,
    teams,
    leads: new Map(leads.map((lead) => [lead.id, lead.name])),
    performance,
    analyses: analyses.map((row) => ({ managerId: row.call.managerId, criteria: row.criteria })),
  });
}

const ratings = createTtlCache<AppRating>(60_000);

export function loadRating(access: Access, period: Period, now: Date): Promise<AppRating> {
  return ratings(`${access.telegramUserId}:${[...access.roles].join()}:${cacheKey(period, now)}`, () => readRating(access, period, now));
}

export const forgetRatings = (): void => ratings.clear();

/** Won and part-paid deals per manager; null for one without an amoCRM user. */
export async function loadRatingRevenue(
  access: Access,
  period: Period,
  now: Date,
): Promise<Array<{ managerId: number; wonCount: number | null; wonAmount: number | null }>> {
  const { managerIds } = await resolveScope(access);
  const [managers, fact] = await Promise.all([
    prisma.manager.findMany({ where: { id: { in: managerIds } }, select: { id: true, amoUserId: true } }),
    loadRevenueFact(period, now),
  ]);
  return managers.map(({ id, amoUserId }) => {
    if (amoUserId === null) return { managerId: id, wonCount: null, wonAmount: null };
    const own = fact.byResponsible.get(amoUserId);
    return { managerId: id, wonCount: own?.wonCount ?? 0, wonAmount: own?.wonAmount ?? 0 };
  });
}

export interface AppCriterion {
  label: string;
  /** Average of 10, one decimal. */
  score: number;
  low: boolean;
}

/** Weakest first: that is what to work on. */
export function averageCriteria(criteria: readonly unknown[]): AppCriterion[] {
  return Object.entries(CRITERIA_LABELS)
    .flatMap(([key, label]) => {
      const scores = criteria.flatMap((item) => {
        const score = item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null;
        return typeof score === "number" ? [score] : [];
      });
      if (scores.length === 0) return [];
      const score = Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10;
      return [{ label, score, low: score <= 5 }];
    })
    .sort((left, right) => left.score - right.score);
}

/** Null for a manager outside the caller's scope, existing or not. */
export async function loadMemberCriteria(access: Access, managerId: number, period: Period, now: Date): Promise<AppCriterion[] | null> {
  const { managerIds } = await resolveScope(access);
  if (!managerIds.includes(managerId)) return null;
  const range = periodRange(period, now);
  const analyses = await prisma.callAnalysis.findMany({
    where: { call: { managerId, startedAt: { gte: range.from, lt: range.to } } },
    select: { criteria: true },
  });
  return averageCriteria(analyses.map((analysis) => analysis.criteria));
}
