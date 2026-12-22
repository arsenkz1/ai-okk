import { prisma } from "../config/database";
import { namesByTelegramId, recordChange, type Actor } from "./adminChanges";
import { formatManagerDisplayName } from "./managerDisplayName";

/**
 * Changes to people, teams and administrators, for the bot's commands and the
 * Mini App alike. Each one is logged. Who may do what is decided by the caller.
 */

export type ManagerRole = "MANAGER" | "TEAMLEAD" | "ROP";

export type AdministrationDatabase = Pick<typeof prisma, "manager" | "team" | "botAdmin" | "telegramLink" | "adminChange">;

export interface PersonChanges {
  role?: ManagerRole;
  /** Null takes the person out of the team. */
  teamId?: number | null;
  /** Fixed monthly rate, UZS. */
  rate?: number;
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
      fixedMonthlyRate: rate === undefined ? undefined : BigInt(Math.round(rate)),
      excludeFromReports: inReports === undefined ? undefined : !inReports,
    },
  });

  const target = formatManagerDisplayName(person.name);
  if (role !== undefined) await recordChange(actor, { action: "role", target, before: person.role, after: role }, db);
  if (teamId !== undefined) await recordChange(actor, { action: "team", target, before: person.team?.name ?? null, after: team?.name ?? null }, db);
  if (rate !== undefined) {
    await recordChange(actor, { action: "rate", target, before: person.fixedMonthlyRate?.toString() ?? null, after: String(Math.round(rate)) }, db);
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

const isSuperadmin = (telegramUserId: string): boolean => telegramUserId === process.env.ADMIN_TELEGRAM_ID;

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
export async function reissueCode(amoUserId: number, actor: Actor): Promise<{ code: string; managerName: string } | null> {
  // Imported here: it pulls Google Sheets and the PBX client.
  const { resetManagerCode } = await import("./managerSync");
  const result = await resetManagerCode(amoUserId);
  if (result) await recordChange(actor, { action: "code", target: formatManagerDisplayName(result.managerName) });
  return result;
}
