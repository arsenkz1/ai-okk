import { prisma } from "../config/database";
import { summarizeError } from "./errorSummary";
import { formatManagerDisplayName } from "./managerDisplayName";

/**
 * The log of administrative changes: who, what, from what to what, and from
 * where. Values are stored raw ("ROP", "2500000"); the app words them.
 */

export type ChangeAction =
  | "role"
  | "team"
  | "rate"
  | "reports"
  | "code"
  | "team_created"
  | "team_deleted"
  | "admin_added"
  | "admin_removed"
  | "phoenix"
  | "phoenix_limit"
  | "phoenix_sweep"
  | "person_added"
  | "person_deleted"
  | "name"
  | "amo_id"
  | "extension"
  | "active"
  | "sync"
  | "team_name"
  | "team_lead"
  | "plan"
  | "call_edited"
  | "call_deleted"
  | "office_added"
  | "office_changed"
  | "office_removed"
  | "schedule"
  | "attendance_rules"
  | "sheet_link";

export interface Actor {
  telegramUserId: string;
  source: "app" | "bot";
}

export interface Change {
  action: ChangeAction;
  /** The person or team it was done to. */
  target?: string;
  before?: string | null;
  after?: string | null;
}

export type ChangesDatabase = Pick<typeof prisma, "adminChange" | "telegramLink">;

/**
 * Called after the change itself. A lost log line must not make a change that
 * did happen look failed, so an error here is only reported.
 */
export async function recordChange(actor: Actor, change: Change, db: ChangesDatabase = prisma): Promise<void> {
  const { action, target, before = null, after = null } = change;
  // Saving a form with the same value changes nothing.
  if ("before" in change && before === after) return;
  try {
    await db.adminChange.create({
      data: { actorTelegramUserId: actor.telegramUserId, source: actor.source, action, target, before, after },
    });
  } catch (error) {
    console.error(`[AdminChange] ${action} by ${actor.telegramUserId} was not logged:`, summarizeError(error));
  }
}

/** Names of the managers behind these accounts; an unlinked one is missing. */
export async function namesByTelegramId(ids: string[], db: ChangesDatabase = prisma): Promise<Map<string, string>> {
  const links = await db.telegramLink.findMany({
    where: { telegramUserId: { in: [...new Set(ids)] } },
    select: { telegramUserId: true, manager: { select: { name: true } } },
  });
  return new Map(links.map((link) => [link.telegramUserId!, formatManagerDisplayName(link.manager.name)]));
}

export interface LoggedChange {
  id: number;
  at: string;
  by: string;
  source: string;
  action: string;
  target: string | null;
  before: string | null;
  after: string | null;
}

/** Newest first. */
export async function loadChanges(limit: number, db: ChangesDatabase = prisma): Promise<{ changes: LoggedChange[]; hasMore: boolean }> {
  const rows = await db.adminChange.findMany({ orderBy: { id: "desc" }, take: limit + 1 });
  const shown = rows.slice(0, limit);
  const names = await namesByTelegramId(shown.map((row) => row.actorTelegramUserId), db);
  return {
    changes: shown.map(({ id, createdAt, actorTelegramUserId, source, action, target, before, after }) => ({
      id, at: createdAt.toISOString(), by: names.get(actorTelegramUserId) ?? `ID ${actorTelegramUserId}`, source, action, target, before, after,
    })),
    hasMore: rows.length > limit,
  };
}
