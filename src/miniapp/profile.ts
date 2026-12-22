import { hasRole, type Access, type BotRole } from "../bot/access";
import { canUseCalculator } from "../bot/actions/salary";
import { canManageAttendance } from "../bot/handlers/attendance";
import { visibleActions } from "../bot/actions/registry";
import type { ActionDefinition, SectionId } from "../bot/actions/types";
import { mainMenuSections } from "../bot/keyboards/mainMenu";
import { isSuperadmin } from "../services/administration";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { IN_APP } from "./inApp";
import { canOpenPeople } from "./people";
import { canRunPhoenix } from "./phoenixRoutes";

/**
 * Who opened the app and what they may open. Sections come from the bot's
 * action registry, so the app and the bot cannot disagree on rights.
 */

export interface AppSection {
  id: SectionId;
  label: string;
  actions: AppAction[];
}

/** Runs in the chat; `id` and `arg` go back in `POST /api/app/actions`. */
export interface AppAction {
  id: string;
  arg?: string;
  label: string;
  /** What it does, when the label alone does not say. */
  hint: string | null;
  /** The bot will ask "Ha / Yo'q" before doing it. */
  confirm: boolean;
  /** The app has a screen for the same thing, so it does not list the action. */
  inApp: boolean;
}

/** Screens drawn by the app itself. */
export type AppScreen = "calls" | "coach" | "rating" | "plans" | "attendance" | "team_attendance" | "salary" | "people" | "phoenix";

export interface AppProfile {
  name: string;
  role: BotRole;
  roles: BotRole[];
  /** The chief administrator, who may edit and delete everything. */
  owner: boolean;
  team: string | null;
  screens: AppScreen[];
  sections: AppSection[];
}

function hintFor(label: string, description: string | undefined): string | null {
  if (!description || description.toLowerCase() === label.toLowerCase()) return null;
  return description[0].toUpperCase() + description.slice(1);
}

function appActions(action: ActionDefinition): AppAction[] {
  const { id, label, command, dangerous = false } = action;
  const shared = { confirm: dangerous, inApp: IN_APP.has(id) };
  if (!action.variants) return [{ id, label, hint: hintFor(label, command?.description), ...shared }];
  return action.variants.map(({ label: variantLabel, arg }) => {
    // Each variant is also a command of its own: /ask_kun, /rating_off.
    const own = command?.menu?.find((entry) => (arg ? entry.command.endsWith(`_${arg}`) : entry.command === id));
    return { id, arg, label: variantLabel, hint: hintFor(variantLabel, own?.description ?? command?.description), ...shared };
  });
}

/** Highest first: the one shown under the name. */
const ROLE_ORDER: readonly BotRole[] = ["admin", "rop", "teamlead", "manager"];

/** The same people as /set_plan. */
export const canManagePlans = (access: Access): boolean => hasRole(access, "admin", "rop");

function screensFor(access: Access): AppScreen[] {
  const attendance = mainMenuSections(access).some((section) => section.id === "attendance");
  return [
    "calls",
    "coach",
    ...(hasRole(access, "admin", "rop", "teamlead") ? ["rating" as const] : []),
    ...(canManagePlans(access) ? ["plans" as const] : []),
    ...(attendance && canManageAttendance(access) ? ["team_attendance" as const] : []),
    ...(attendance && access.roles.has("manager") ? ["attendance" as const] : []),
    ...(canUseCalculator(access) ? ["salary" as const] : []),
    ...(canOpenPeople(access) ? ["people" as const] : []),
    ...(canRunPhoenix(access) ? ["phoenix" as const] : []),
  ];
}

export function buildProfile(access: Access, firstName: string): AppProfile {
  const roles = ROLE_ORDER.filter((role) => access.roles.has(role));
  return {
    name: access.manager ? formatManagerDisplayName(access.manager.name) : firstName || "Administrator",
    role: roles[0],
    roles,
    owner: isSuperadmin(access.telegramUserId),
    team: access.manager?.team?.name ?? null,
    screens: screensFor(access),
    sections: mainMenuSections(access)
      .filter((section) => section.id !== "help")
      .map((section) => ({
        id: section.id,
        label: section.label,
        actions: visibleActions(access, section.id)
          // Conditional buttons belong to a running bot dialog.
          .filter((action) => !action.showWhen)
          .flatMap(appActions),
      }))
      .filter((section) => section.actions.length > 0),
  };
}
