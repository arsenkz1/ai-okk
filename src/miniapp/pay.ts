import type { LinkedManager } from "../bot/access";
import type { AmoLeadFact } from "../services/amoListingParams";
import { localDate, monthDates } from "../services/attendance";
import { planMonthRange } from "../services/performanceData";
import { payWeeks, weekPlans, type PayWeek } from "../services/payWeeks";
import { almatyPlanMonth, formatPlanMonth, getManagerPlans, type PlanMonth } from "../services/salesPlan";
import { parseAmount, WON_STATUS_ID } from "../services/salesRevenuePolicy";
import type { AttendanceStore } from "./attendanceRoutes";
import { createTtlCache } from "./ttlCache";

/**
 * A sales manager's figures for each pay week: their share of the plan, the
 * days with an arrival, and what they sold. Sales come separately, as they are
 * listed in amoCRM and may take long. The pay itself is computed on the page.
 */

export interface AppPayWeek {
  from: string;
  to: string;
  /** Null when no plan is set for the month. */
  plan: number | null;
  /** Null when nobody marked an arrival: unknown, not zero. */
  days: number | null;
}

/** At the turn of the month the last week is still the one people ask about. */
export type PayMonth = "current" | "previous";
export const isPayMonth = (value: unknown): value is PayMonth => value === "current" || value === "previous";

export function payMonthOf(which: PayMonth, now: Date): PlanMonth {
  const { year, month } = almatyPlanMonth(now);
  if (which === "current") return { year, month };
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** Weeks that have begun. */
export function startedWeeks(weeks: readonly PayWeek[], now: Date): PayWeek[] {
  const today = localDate(now);
  return weeks.filter((week) => week.from <= today);
}

/** `store` is null while attendance is off. */
export async function loadPayWeeks(managerId: number, which: PayMonth, now: Date, store: Pick<AttendanceStore, "loadDays"> | null): Promise<AppPayWeek[]> {
  const month = payMonthOf(which, now);
  const weeks = payWeeks(month);
  const [plans, days] = await Promise.all([
    getManagerPlans([managerId], month),
    store ? store.loadDays([managerId], monthDates(formatPlanMonth(month)), now) : [],
  ]);
  const target = plans.get(managerId);
  const shares = target ? weekPlans(target, weeks) : null;
  return startedWeeks(weeks, now).map(({ from, to }, index) => ({
    from,
    to,
    plan: shares && shares[index],
    days: days.filter((day) => day.arrivedAt && day.date >= from && day.date <= to).length || null,
  }));
}

/** Won deals by the day they were closed, as the plan counts them. Part-paid ones are not a sale yet. */
export function weekSales(leads: readonly AmoLeadFact[], amoUserId: number, weeks: readonly PayWeek[]): number[] {
  const own = new Map(leads
    .filter((lead) => lead.responsibleUserId === amoUserId && lead.statusId === WON_STATUS_ID && lead.closedAt)
    .map((lead) => [lead.id, { date: localDate(lead.closedAt!), amount: parseAmount(lead.price) ?? 0 }]));
  return weeks.map(({ from, to }) => [...own.values()]
    .reduce((sum, { date, amount }) => (date >= from && date <= to ? sum + amount : sum), 0));
}

/** One listing serves everybody: it covers the whole company anyway. */
const closedLeads = createTtlCache<AmoLeadFact[]>(5 * 60_000);

/** In the order of `loadPayWeeks`; null when the manager is not tied to an amoCRM user. */
export async function loadPaySales(manager: Pick<LinkedManager, "amoUserId">, which: PayMonth, now: Date): Promise<number[] | null> {
  if (manager.amoUserId === null) return null;
  const month = payMonthOf(which, now);
  const leads = await closedLeads(formatPlanMonth(month), async () => {
    // amocrm.ts wires a queue when it loads.
    const { fetchLeadsClosedInRange } = await import("../services/amocrm");
    const range = planMonthRange(month);
    return fetchLeadsClosedInRange({ from: range.from, to: range.to < now ? range.to : now });
  });
  return weekSales(leads, manager.amoUserId, startedWeeks(payWeeks(month), now));
}
