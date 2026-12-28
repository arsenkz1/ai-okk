import { prisma } from "../config/database";
import { changePerson, saveTeam, type AdministrationDatabase } from "./administration";
import { recordChange, type Actor } from "./adminChanges";
import { formatManagerDisplayName } from "./managerDisplayName";
import { fetchStaff, type SheetPerson, type StaffSheetConfig } from "./staffSheet";

/**
 * The spreadsheet's employees next to our managers. The two lists share no id,
 * so people are matched by name; the owner settles what a name cannot.
 */

type Database = AdministrationDatabase & Pick<typeof prisma, "staffMember" | "$transaction">;

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu",
  я: "ya", қ: "q", ғ: "g", ў: "o", ҳ: "h",
};
const PATRONYMIC = new Set(["ogli", "ugli", "qizi", "kizi"]);

/** The same words for "Ibrohimova Iroda", "Iroda IBROHIMOVA 104 pbx" and "Ирода Иброҳимова". */
export function nameWords(name: string): string[] {
  const latin = [...formatManagerDisplayName(name).toLowerCase()].map((letter) => CYRILLIC[letter] ?? letter).join("");
  const words = latin.replace(/['’‘ʻʼ`´]/g, "").replace(/x/g, "h").split(/[^a-z]+/);
  return [...new Set(words)].filter((word) => word.length > 1 && !PATRONYMIC.has(word));
}

interface Named {
  name: string;
}

export interface NameMatch {
  managerId: number;
  /** Two words agree. A first name alone is only a guess. */
  sure: boolean;
}

/** Only pairs where neither side has another candidate. */
export function matchByName(
  staff: ReadonlyArray<Named & { id: string }>,
  managers: ReadonlyArray<Named & { id: number }>,
): Map<string, NameMatch> {
  const matches = new Map<string, NameMatch>();
  let left = staff.map(({ id, name }) => ({ id, words: nameWords(name) }));
  let free = managers.map(({ id, name }) => ({ id, words: nameWords(name) }));
  const contained = (a: string[], b: string[]): boolean => {
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    return short.length > 0 && short.every((word) => long.includes(word));
  };
  const rules: Array<{ sure: boolean; fits: (a: string[], b: string[]) => boolean }> = [
    { sure: true, fits: (a, b) => a.length === b.length && a.length > 1 && contained(a, b) },
    { sure: true, fits: (a, b) => Math.min(a.length, b.length) > 1 && contained(a, b) },
    { sure: false, fits: contained },
  ];
  for (const { sure, fits } of rules) {
    const pairs = left.flatMap((person) => free.filter((manager) => fits(person.words, manager.words)).map((manager) => [person.id, manager.id] as const));
    for (const [staffId, managerId] of pairs) {
      if (pairs.filter((pair) => pair[0] === staffId || pair[1] === managerId).length === 1) matches.set(staffId, { managerId, sure });
    }
    const taken = new Set([...matches.values()].map((match) => match.managerId));
    left = left.filter((person) => !matches.has(person.id));
    free = free.filter((manager) => !taken.has(manager.id));
  }
  return matches;
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

async function loadFree(db: Database) {
  const [staff, managers] = await Promise.all([
    db.staffMember.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.manager.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true } }),
  ]);
  const linked = new Set(staff.map((person) => person.managerId));
  const matches = matchByName(
    staff.filter((person) => person.managerId === null && !person.linkedByHand),
    managers.filter((manager) => !linked.has(manager.id)),
  );
  return { staff, managers, matches };
}

/** Brings the list over and links whom the name leaves no doubt about. */
export async function syncStaff(
  config: StaffSheetConfig,
  options: { db?: Database; fetch?: (config: StaffSheetConfig) => Promise<SheetPerson[]>; now?: Date } = {},
): Promise<{ people: number; linked: number }> {
  const { db = prisma, fetch = fetchStaff, now = new Date() } = options;
  const people = await fetch(config);
  await db.$transaction([
    ...people.map(({ id, ...data }) => db.staffMember.upsert({
      where: { id }, create: { id, ...data, syncedAt: now }, update: { ...data, active: true, syncedAt: now },
    })),
    // Whoever left frees our manager: they may be back under a new id.
    db.staffMember.updateMany({
      where: { id: { notIn: people.map((person) => person.id) } }, data: { active: false, managerId: null, linkedByHand: false },
    }),
  ]);
  let linked = 0;
  for (const [id, match] of (await loadFree(db)).matches) {
    if (!match.sure) continue;
    linked += (await db.staffMember.updateMany({ where: { id, managerId: null }, data: { managerId: match.managerId } })).count;
  }
  return { people: people.length, linked };
}

export interface StaffLink {
  staffId: string;
  /** Null: nobody of ours, and do not guess again. */
  managerId: number | null;
}

/** False when somebody in the request does not exist; then nothing changes. */
export async function linkStaff(links: readonly StaffLink[], actor: Actor, db: Database = prisma): Promise<boolean> {
  const wanted = links.flatMap((link) => link.managerId ?? []);
  const [staff, managers] = await Promise.all([
    db.staffMember.findMany({ where: { id: { in: links.map((link) => link.staffId) } }, include: { manager: { select: { name: true } } } }),
    db.manager.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } }),
  ]);
  if (staff.length !== links.length || managers.length !== wanted.length) return false;
  await db.$transaction([
    // First free everybody involved: one manager is one person there.
    db.staffMember.updateMany({ where: { managerId: { in: wanted } }, data: { managerId: null } }),
    ...links.map(({ staffId, managerId }) => db.staffMember.update({ where: { id: staffId }, data: { managerId, linkedByHand: true } })),
  ]);
  const nameOf = (id: number | null): string | null => {
    const manager = managers.find((item) => item.id === id);
    return manager ? formatManagerDisplayName(manager.name) : null;
  };
  for (const { staffId, managerId } of links) {
    const person = staff.find((item) => item.id === staffId)!;
    await recordChange(actor, {
      action: "sheet_link", target: person.name, before: person.manager && formatManagerDisplayName(person.manager.name), after: nameOf(managerId),
    }, db);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

/** How a team lead may be called in the role column. The sheet names teams "Otabek ROP". */
const LEAD_WORD = /\b(rop|rahbar\w*|boshliq\w*|team\s*lead|tim\s*lid|teamlead|timlid|lead|lider)\b|РОП|руковод|тимлид|лидер/i;
const teamKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

export interface StaffOverview {
  syncedAt: string | null;
  staff: Array<{
    id: string;
    name: string;
    role: string | null;
    team: string | null;
    hasPhone: boolean;
    managerId: number | null;
    /** Their first name fits only this manager. */
    guessId: number | null;
  }>;
  /** `teamId` is the team of ours it will become; null opens a new one. */
  teams: Array<{ name: string; leadId: number | null; teamId: number | null }>;
}

export async function loadStaff(db: Database = prisma): Promise<StaffOverview> {
  const [{ staff, managers, matches }, teams] = await Promise.all([loadFree(db), db.team.findMany()]);
  const canLead = new Set(managers.filter((manager) => manager.role !== "ROP").map((manager) => manager.id));
  const names = [...new Map(staff.flatMap(({ team }) => (team ? [[teamKey(team), team] as const] : []))).values()].sort((a, b) => a.localeCompare(b));

  const leadOf = (name: string, currentId: number | null): number | null => {
    const inSheet = staff.filter((person) => person.team && teamKey(person.team) === teamKey(name) && person.role && LEAD_WORD.test(person.role));
    const named = inSheet.length === 1 ? inSheet[0].managerId : null;
    if (named !== null && canLead.has(named)) return named;
    if (currentId !== null && canLead.has(currentId)) return currentId;
    // "Otabek ROP": the only one of our team leads with that name.
    const words = nameWords(name.replace(LEAD_WORD, " "));
    const namesakes = managers.filter((manager) => manager.role === "TEAMLEAD" && words.length > 0 && words.every((word) => nameWords(manager.name).includes(word)));
    return namesakes.length === 1 ? namesakes[0].id : null;
  };

  const syncedAt = staff.reduce<Date | null>((latest, { syncedAt: at }) => (!latest || at > latest ? at : latest), null);
  return {
    syncedAt: syncedAt?.toISOString() ?? null,
    staff: staff.map(({ id, name, role, team, phone, managerId }) => ({
      id, name, role, team, hasPhone: phone !== null, managerId, guessId: managerId === null ? matches.get(id)?.managerId ?? null : null,
    })),
    teams: names.map((name) => {
      const leadId = leadOf(name, teams.find((team) => teamKey(team.name) === teamKey(name))?.teamLeadId ?? null);
      return { name, leadId, teamId: findTeam(name, leadId, teams, names)?.id ?? null };
    }),
  };
}

/** By name; else the lead's present team, unless it is another team of the sheet. */
function findTeam<T extends { name: string; teamLeadId: number | null }>(name: string, leadId: number | null, teams: readonly T[], sheetNames: readonly string[]): T | undefined {
  const keys = new Set(sheetNames.map(teamKey));
  return teams.find((team) => teamKey(team.name) === teamKey(name))
    ?? (leadId === null ? undefined : teams.find((team) => team.teamLeadId === leadId && !keys.has(teamKey(team.name))));
}

/**
 * Makes our teams those of the spreadsheet. Only linked people move; nobody is
 * taken out of a team for being absent from the sheet, and our other teams
 * stay. Null when a team or a lead is unknown; then nothing has changed.
 */
export async function applyTeams(
  input: ReadonlyArray<{ name: string; leadId: number | null }>,
  actor: Actor,
  db: Database = prisma,
): Promise<{ teams: number; moved: number; changedRoles: number[] } | null> {
  const staff = await db.staffMember.findMany({
    where: { active: true, managerId: { not: null }, team: { not: null } },
    include: { manager: { select: { id: true, role: true, isActive: true, teamId: true } } },
  });
  const known = new Set((await db.staffMember.findMany({ where: { active: true, team: { not: null } }, select: { team: true } })).map((row) => teamKey(row.team!)));
  const leadIds = input.flatMap((team) => team.leadId ?? []);
  const leads = await db.manager.findMany({ where: { id: { in: leadIds }, isActive: true, role: { not: "ROP" } }, select: { id: true } });
  if (leads.length !== leadIds.length || input.some((team) => !known.has(teamKey(team.name)))) return null;

  const names = input.map((team) => team.name);
  const teamIds = new Map<string, number>();
  const changedRoles: number[] = [];
  for (const { name, leadId } of input) {
    const existing = findTeam(name, leadId, await db.team.findMany(), names);
    let id = existing?.id;
    if (!existing || existing.name !== name || existing.teamLeadId !== leadId) {
      const members = existing ? await db.manager.findMany({ where: { teamId: existing.id, isActive: true }, select: { id: true } }) : [];
      const saved = await saveTeam({ id: existing?.id ?? null, name, leadId, memberIds: members.map((member) => member.id) }, actor, db);
      if (!saved) return null;
      id = saved.id;
      changedRoles.push(...saved.changedRoles);
    }
    teamIds.set(teamKey(name), id!);
  }

  // A lead belongs to the team they lead, and a ROP to no team in particular.
  const leading = new Set((await db.team.findMany()).map((team) => team.teamLeadId));
  let moved = 0;
  for (const { manager, team } of staff) {
    const teamId = teamIds.get(teamKey(team!));
    if (!manager || !teamId || !manager.isActive || manager.role === "ROP" || manager.teamId === teamId || leading.has(manager.id)) continue;
    await changePerson(manager.id, { teamId }, actor, db);
    moved += 1;
  }
  return { teams: teamIds.size, moved, changedRoles: [...new Set(changedRoles)] };
}
