import { prisma } from "../config/database";
import { ownerIds } from "../config/owners";
import { hasRole, type Access } from "../bot/access";
import { namesByTelegramId } from "../services/adminChanges";
import type { ManagerRole } from "../services/administration";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { teamIdsLedBy } from "../services/managerRate";

/**
 * People, teams and administrators for the management screen. Rights are those
 * of the bot's commands: administrators do everything, ROPs decide who counts
 * in reports, team leads set rates in their own team.
 */

export interface PeopleRights {
  /** Roles, teams, access codes, administrators and the log. */
  manage: boolean;
  rates: boolean;
  reports: boolean;
}

export interface AppPerson {
  id: number;
  name: string;
  role: ManagerRole;
  teamId: number | null;
  active: boolean;
  inReports: boolean;
  /** `issued`: a code was given but not used yet. */
  telegram: "linked" | "issued" | "none";
  /** Codes are issued by amoCRM user. */
  amoUserId: number | null;
  /** OnlinePBX extension. */
  internalNumber: string | null;
  /** Kept by hand: the OnlinePBX sync does not touch this person. */
  syncLocked: boolean;
  /** Only for those who may set it. */
  rate: number | null;
}

export interface AppTeam {
  id: number;
  name: string;
  leadId: number | null;
}

export interface AppAdmin {
  telegramUserId: string;
  name: string | null;
  /** Null for an owner, who comes from the environment and cannot be removed. */
  addedBy: string | null;
  owner: boolean;
}

export interface AppPeople {
  can: PeopleRights;
  /** The reader's own Telegram id: what to put into the settings to become a chief administrator. */
  you: string;
  people: AppPerson[];
  teams: AppTeam[];
  /** Empty unless `can.manage`. */
  admins: AppAdmin[];
}

export const canOpenPeople = (access: Access): boolean => hasRole(access, "admin", "rop", "teamlead");

export const rightsOf = (access: Access): PeopleRights => ({
  manage: hasRole(access, "admin"),
  rates: hasRole(access, "admin", "teamlead"),
  reports: hasRole(access, "admin", "rop"),
});

export async function loadPeople(access: Access): Promise<AppPeople> {
  const can = rightsOf(access);
  // Without a company-wide right it is a team lead: their own active people.
  const ledTeams = can.reports ? null : await teamIdsLedBy({ id: access.manager!.id, teamId: access.manager!.teamId });
  const [managers, teams, admins] = await Promise.all([
    prisma.manager.findMany({
      where: ledTeams ? { teamId: { in: ledTeams }, isActive: true } : {},
      orderBy: { name: "asc" },
      include: { telegramLinks: { where: { status: { in: ["issued", "used"] } }, select: { status: true } } },
    }),
    prisma.team.findMany({ where: ledTeams ? { id: { in: ledTeams } } : {}, orderBy: { name: "asc" } }),
    can.manage ? loadAdmins() : [],
  ]);
  return {
    can,
    you: access.telegramUserId,
    people: managers.map((manager) => ({
      id: manager.id,
      name: formatManagerDisplayName(manager.name),
      role: manager.role,
      teamId: manager.teamId,
      active: manager.isActive,
      inReports: !manager.excludeFromReports,
      telegram: manager.telegramLinks.some((link) => link.status === "used") ? "linked" : manager.telegramLinks.length > 0 ? "issued" : "none",
      amoUserId: manager.amoUserId,
      internalNumber: manager.internalNumber,
      syncLocked: manager.syncLocked,
      rate: can.rates && manager.fixedMonthlyRate !== null ? Number(manager.fixedMonthlyRate) : null,
    })),
    teams: teams.map(({ id, name, teamLeadId }) => ({ id, name, leadId: teamLeadId })),
    admins,
  };
}

async function loadAdmins(): Promise<AppAdmin[]> {
  const owners = ownerIds();
  const added = (await prisma.botAdmin.findMany({ orderBy: { createdAt: "asc" } })).filter((admin) => !owners.includes(admin.telegramUserId));
  const ids = [...owners, ...added.flatMap((admin) => [admin.telegramUserId, admin.addedBy ?? []].flat())];
  const names = await namesByTelegramId(ids);
  return [
    ...owners.map((telegramUserId) => ({ telegramUserId, name: names.get(telegramUserId) ?? null, addedBy: null, owner: true })),
    ...added.map(({ telegramUserId, addedBy }) => ({
      telegramUserId, name: names.get(telegramUserId) ?? null, addedBy: addedBy && (names.get(addedBy) ?? `ID ${addedBy}`), owner: false,
    })),
  ];
}

/** The Telegram account a person is linked with. */
export async function telegramIdOf(managerId: number): Promise<string | null> {
  const link = await prisma.telegramLink.findFirst({ where: { managerId, status: "used" }, select: { telegramUserId: true } });
  return link?.telegramUserId ?? null;
}
