import { prisma } from "../config/database";
import type { Access } from "../bot/access";
import { changePlan } from "../services/administration";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { loadPlanProgress, planMonthRange } from "../services/performanceData";
import { getManagerPlans, type PlanMonth } from "../services/salesPlan";
import { forgetSummaries, resolveScope } from "./summary";
import { forgetRatings } from "./team";

/** Monthly plans of the salespeople; administrators and ROPs only, like /set_plan. */

export interface AppPlan {
  managerId: number;
  name: string;
  teamId: number | null;
  team: string | null;
  /** Null until somebody sets it. */
  target: number | null;
  achieved: number | null;
  /** Last month's target, to repeat with one tap. */
  previous: number | null;
}

export const previousMonth = ({ year, month }: PlanMonth): PlanMonth => (
  month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
);

export async function loadPlans(access: Access, month: PlanMonth): Promise<AppPlan[]> {
  const { managerIds } = await resolveScope(access);
  const [managers, progress, before] = await Promise.all([
    prisma.manager.findMany({
      where: { id: { in: managerIds } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, teamId: true, team: { select: { name: true } } },
    }),
    loadPlanProgress(managerIds, month, planMonthRange(month)),
    getManagerPlans(managerIds, previousMonth(month)),
  ]);
  return managers.map((manager) => ({
    managerId: manager.id,
    name: formatManagerDisplayName(manager.name),
    teamId: manager.teamId,
    team: manager.team?.name ?? null,
    target: progress.get(manager.id)?.target ?? null,
    achieved: progress.get(manager.id)?.achieved ?? null,
    previous: before.get(manager.id) ?? null,
  }));
}

/** A null amount removes the plan. False when the manager is not one of those the list shows. */
export async function savePlan(access: Access, input: { managerId: number; month: PlanMonth; amountTarget: number | null }): Promise<boolean> {
  const { managerIds } = await resolveScope(access);
  if (!managerIds.includes(input.managerId)) return false;
  await changePlan(input, { telegramUserId: access.telegramUserId, source: "app" });
  // The person who changed it must not see the old number for another minute.
  forgetSummaries();
  forgetRatings();
  return true;
}
