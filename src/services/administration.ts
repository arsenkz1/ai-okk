import { prisma } from "../config/database";
import { namesByTelegramId, recordChange, type Actor } from "./adminChanges";
import { formatManagerDisplayName } from "./managerDisplayName";
import { formatPlanMonth, setManagerPlan, type PlanMonth } from "./salesPlan";

/**
 * Changes to people, teams and administrators, for the bot's commands and the
 * Mini App alike. Each one is logged. Who may do what is decided by the caller.
 */

export type ManagerRole = "MANAGER" | "TEAMLEAD" | "ROP";

export type AdministrationDatabase = Pick<typeof prisma, "manager" | "team" | "botAdmin" | "telegramLink" | "adminChange">;
type Outcome<T extends string> = Promise<"saved" | T>;

export interface PersonChanges {
  role?: ManagerRole;
  /** Null takes the person out of the team. */
  teamId?: number | null;
  /** Fixed monthly rate, UZS; null clears it. */
  rate?: number | null;
  inReports?: boolean;
}

const yesNo = (value: boolean): string => (value ? "yes" : "no");

/** False when the person or the team does not exist. */
export async function changePerson(
  managerId: number,
  changes: PersonChanges,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<boolean> {
  const { role, teamId, rate, inReports } = changes;
  const [person, team] = await Promise.all([
    db.manager.findUnique({ where: { id: managerId }, include: { team: true } }),
    teamId ? db.team.findUnique({ where: { id: teamId } }) : null,
  ]);
  if (!person || (teamId && !team)) return false;

  await db.manager.update({
    where: { id: managerId },
    data: {
      role,
      teamId,
      fixedMonthlyRate: rate == null ? rate : BigInt(Math.round(rate)),
      excludeFromReports: inReports === undefined ? undefined : !inReports,
    },
  });

  const target = formatManagerDisplayName(person.name);
  if (role !== undefined) await recordChange(actor, { action: "role", target, before: person.role, after: role }, db);
  if (teamId !== undefined) await recordChange(actor, { action: "team", target, before: person.team?.name ?? null, after: team?.name ?? null }, db);
  if (rate !== undefined) {
    await recordChange(actor, { action: "rate", target, before: person.fixedMonthlyRate?.toString() ?? null, after: rate === null ? null : String(Math.round(rate)) }, db);
  }
  if (inReports !== undefined) {
    await recordChange(actor, { action: "reports", target, before: yesNo(!person.excludeFromReports), after: yesNo(inReports) }, db);
  }
  return true;
}

/** Makes the person a team lead: of the team they already head, or of a new one. */
export async function appointTeamLead(
  managerId: number,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<{ id: number; name: string } | null> {
  const person = await db.manager.findUnique({ where: { id: managerId } });
  if (!person) return null;
  let team = await db.team.findFirst({ where: { teamLeadId: managerId } });
  if (!team) {
    team = await db.team.create({ data: { name: `${person.name} jamoasi`, teamLeadId: managerId } });
    await recordChange(actor, { action: "team_created", target: team.name }, db);
  }
  await changePerson(managerId, { role: "TEAMLEAD", teamId: team.id }, actor, db);
  return { id: team.id, name: team.name };
}

/** Its members stay, without a team. Null when there is no such team. */
export async function deleteTeam(
  teamId: number,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<{ name: string; members: string[] } | null> {
  const team = await db.team.findUnique({ where: { id: teamId } });
  if (!team) return null;
  const members = await db.manager.findMany({ where: { teamId }, select: { name: true }, orderBy: { name: "asc" } });
  await db.manager.updateMany({ where: { teamId }, data: { teamId: null } });
  await db.team.delete({ where: { id: teamId } });
  await recordChange(actor, { action: "team_deleted", target: team.name }, db);
  return { name: team.name, members: members.map((member) => member.name) };
}

// --- For the owner only ---

/** Who the person is: what the OnlinePBX sync otherwise keeps up to date. */
export interface PersonDetails {
  name?: string;
  amoUserId?: number | null;
  /** OnlinePBX extension; calls are matched to people by it. */
  internalNumber?: string | null;
  active?: boolean;
  /** Set by hand; changing the name, extension or status switches it on. */
  syncLocked?: boolean;
}

const isTaken = (error: unknown): boolean => (error as { code?: string } | null)?.code === "P2002";

/** `taken`: the amoCRM ID or the extension belongs to somebody else. */
export async function editPerson(
  managerId: number,
  details: PersonDetails,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Outcome<"missing" | "taken"> {
  const person = await db.manager.findUnique({ where: { id: managerId } });
  if (!person) return "missing";
  const { name, amoUserId, active } = details;
  const leaving = active === false && person.isActive;
  // Somebody else may get the extension of a person who left, as in the sync.
  const internalNumber = leaving ? null : details.internalNumber;
  const byHand = name !== undefined || internalNumber !== undefined || active !== undefined;
  const syncLocked = byHand ? true : details.syncLocked;
  try {
    await db.manager.update({
      where: { id: managerId },
      data: {
        name, amoUserId, internalNumber, syncLocked, isActive: active,
        deactivatedAt: active === undefined ? undefined : active ? null : person.deactivatedAt ?? new Date(),
      },
    });
  } catch (error) {
    if (isTaken(error)) return "taken";
    throw error;
  }
  if (leaving) await db.telegramLink.updateMany({ where: { managerId, status: "issued" }, data: { status: "expired" } });

  const target = formatManagerDisplayName(name ?? person.name);
  if (name !== undefined) await recordChange(actor, { action: "name", target, before: formatManagerDisplayName(person.name), after: target }, db);
  if (amoUserId !== undefined) {
    await recordChange(actor, { action: "amo_id", target, before: person.amoUserId?.toString() ?? null, after: amoUserId?.toString() ?? null }, db);
  }
  if (internalNumber !== undefined) await recordChange(actor, { action: "extension", target, before: person.internalNumber, after: internalNumber }, db);
  if (active !== undefined) await recordChange(actor, { action: "active", target, before: yesNo(person.isActive), after: yesNo(active) }, db);
  if (syncLocked !== undefined) await recordChange(actor, { action: "sync", target, before: yesNo(!person.syncLocked), after: yesNo(!syncLocked) }, db);
  return "saved";
}

/** A person OnlinePBX does not know of; the sync leaves them alone. */
export async function createPerson(
  input: { name: string; teamId: number | null; amoUserId: number | null; internalNumber: string | null },
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<number | "missing" | "taken"> {
  if (input.teamId !== null && !(await db.team.findUnique({ where: { id: input.teamId } }))) return "missing";
  try {
    const { id } = await db.manager.create({ data: { ...input, syncLocked: true } });
    await recordChange(actor, { action: "person_added", target: formatManagerDisplayName(input.name) }, db);
    return id;
  } catch (error) {
    if (isTaken(error)) return "taken";
    throw error;
  }
}

/** Only somebody added by mistake. `in_use`: reports would lose their calls, plans or sales. */
export async function deletePerson(
  managerId: number,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Outcome<"missing" | "in_use"> {
  const person = await db.manager.findUnique({
    where: { id: managerId },
    include: {
      _count: { select: { calls: true, salesPlans: true, paymentEvents: true, dailySummaries: true, aiSessions: true, attendanceCheckIns: true } },
    },
  });
  if (!person) return "missing";
  // A restricted account still needs its amoCRM rights given back.
  if (person.isAmoCrmRestricted || Object.values(person._count).some((count) => count > 0)) return "in_use";
  await db.team.updateMany({ where: { teamLeadId: managerId }, data: { teamLeadId: null } });
  await db.telegramLink.deleteMany({ where: { managerId } });
  await db.manager.delete({ where: { id: managerId } });
  await recordChange(actor, { action: "person_deleted", target: formatManagerDisplayName(person.name) }, db);
  return "saved";
}

export interface TeamInput {
  /** Null opens a new team. */
  id: number | null;
  name: string;
  leadId: number | null;
  /** Everybody who works in the team; the lead is always one of them. */
  memberIds: readonly number[];
}

/**
 * Name, lead and members at once. A replaced lead stays in the team as a
 * manager: a team lead in it would keep seeing its figures. Returns the people
 * whose rights changed, or null when the team or the lead does not exist.
 */
export async function saveTeam(
  input: TeamInput,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<{ id: number; changedRoles: number[] } | null> {
  const { name, leadId } = input;
  const [existing, lead] = await Promise.all([
    input.id === null ? null : db.team.findUnique({ where: { id: input.id } }),
    leadId === null ? null : db.manager.findUnique({ where: { id: leadId } }),
  ]);
  // A ROP outranks a team lead; making them one here would take rights away.
  if ((input.id !== null && !existing) || (leadId !== null && (!lead || !lead.isActive || lead.role === "ROP"))) return null;

  const formerId = existing?.teamLeadId ?? null;
  const former = formerId === null ? null : formerId === leadId ? lead : await db.manager.findUnique({ where: { id: formerId } });
  if (leadId !== null) {
    await db.team.updateMany({ where: { teamLeadId: leadId, ...(existing && { id: { not: existing.id } }) }, data: { teamLeadId: null } });
  }
  const team = existing
    ? await db.team.update({ where: { id: existing.id }, data: { name, teamLeadId: leadId } })
    : await db.team.create({ data: { name, teamLeadId: leadId } });
  if (existing) await recordChange(actor, { action: "team_name", target: name, before: existing.name, after: name }, db);
  else await recordChange(actor, { action: "team_created", target: name }, db);
  await recordChange(actor, {
    action: "team_lead", target: name,
    before: former && formatManagerDisplayName(former.name),
    after: lead && formatManagerDisplayName(lead.name),
  }, db);

  const changedRoles: number[] = [];
  if (former && former.id !== leadId && former.role === "TEAMLEAD") {
    await changePerson(former.id, { role: "MANAGER" }, actor, db);
    changedRoles.push(former.id);
  }
  if (lead) {
    await changePerson(lead.id, { role: "TEAMLEAD", teamId: team.id }, actor, db);
    if (lead.role !== "TEAMLEAD") changedRoles.push(lead.id);
  }

  const wanted = new Set(input.memberIds);
  if (leadId !== null) wanted.add(leadId);
  const members = await db.manager.findMany({ where: { teamId: team.id, isActive: true }, select: { id: true } });
  for (const { id } of members) if (!wanted.delete(id)) await changePerson(id, { teamId: null }, actor, db);
  for (const id of wanted) await changePerson(id, { teamId: team.id }, actor, db);
  return { id: team.id, changedRoles };
}

/** A null amount removes the plan. */
export async function changePlan(
  input: { managerId: number; month: PlanMonth; amountTarget: number | null },
  actor: Actor,
  db: Pick<typeof prisma, "manager" | "salesPlan" | "adminChange" | "telegramLink"> = prisma,
): Promise<void> {
  const { managerId, month, amountTarget } = input;
  const [person, plan] = await Promise.all([
    db.manager.findUnique({ where: { id: managerId }, select: { name: true } }),
    db.salesPlan.findUnique({ where: { managerId_year_month: { managerId, ...month } }, select: { amountTarget: true } }),
  ]);
  if (amountTarget === null) await db.salesPlan.deleteMany({ where: { managerId, ...month } });
  else await setManagerPlan({ managerId, month, amountTarget, setByTelegramUserId: actor.telegramUserId }, db);
  await recordChange(actor, {
    action: "plan",
    target: `${formatManagerDisplayName(person?.name ?? `ID ${managerId}`)}, ${formatPlanMonth(month)}`,
    before: plan?.amountTarget.toString() ?? null,
    after: amountTarget?.toString() ?? null,
  }, db);
}

// --- Administrators ---

export const isSuperadmin = (telegramUserId: string): boolean => telegramUserId === process.env.ADMIN_TELEGRAM_ID;

const accountName = async (telegramUserId: string, db: AdministrationDatabase): Promise<string> => (
  (await namesByTelegramId([telegramUserId], db)).get(telegramUserId) ?? `ID ${telegramUserId}`
);

export async function addAdmin(telegramUserId: string, actor: Actor, db: AdministrationDatabase = prisma): Promise<"added" | "superadmin"> {
  if (isSuperadmin(telegramUserId)) return "superadmin";
  const addedBy = actor.telegramUserId;
  await db.botAdmin.upsert({ where: { telegramUserId }, update: { addedBy }, create: { telegramUserId, addedBy } });
  await recordChange(actor, { action: "admin_added", target: await accountName(telegramUserId, db) }, db);
  return "added";
}

export async function removeAdmin(
  telegramUserId: string,
  actor: Actor,
  db: AdministrationDatabase = prisma,
): Promise<"removed" | "missing" | "superadmin"> {
  if (isSuperadmin(telegramUserId)) return "superadmin";
  const { count } = await db.botAdmin.deleteMany({ where: { telegramUserId } });
  if (count === 0) return "missing";
  await recordChange(actor, { action: "admin_removed", target: await accountName(telegramUserId, db) }, db);
  return "removed";
}

/** A new one-time code; the old link stops working. The code itself is not logged. */
export async function reissueCode(who: { amoUserId: number } | { id: number }, actor: Actor): Promise<{ code: string; managerName: string } | null> {
  // Imported here: it pulls Google Sheets and the PBX client.
  const { resetManagerCode } = await import("./managerSync");
  const result = await resetManagerCode(who);
  if (result) await recordChange(actor, { action: "code", target: formatManagerDisplayName(result.managerName) });
  return result;
}
