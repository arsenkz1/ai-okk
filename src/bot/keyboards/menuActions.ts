import type TelegramBot from "node-telegram-bot-api";
import { commandsMovedToApp, menuMovedToApp, webAppUrl } from "../../miniapp/config";
import { IN_APP } from "../../miniapp/inApp";
import type { Access } from "../access";
import { getAction, isAllowed, visibleActions } from "../actions/registry";
import type { ActionDefinition, SectionId } from "../actions/types";

/**
 * Which actions get a button in the bot. All the user may run, until
 * `BOT_MENU_IN_APP` moves those with a screen of their own to the Mini App.
 * `BOT_COMMANDS_IN_APP` then does the same to their commands. Buttons of older
 * messages and the app keep working from the full registry.
 */

/** Its button sends a location from the chat, and the reminders point at it. */
const STAYS_IN_MENU: ReadonlySet<string> = new Set(["keldim"]);

export function hasMovedToApp(action: ActionDefinition, access: Access): boolean {
  return IN_APP.has(action.id) && !STAYS_IN_MENU.has(action.id) && menuMovedToApp(access);
}

/** The brake on amoCRM writes has to work from the chat even when the app does not open. */
const STAYS_A_COMMAND: ReadonlySet<string> = new Set(["inactivity_off"]);
/** `/set_plan` without arguments is a separate usage hint. */
const HINT_OF: Readonly<Record<string, string>> = { set_plan_usage: "set_plan" };

/** Whether typing this action's command should lead to the app instead of running it. */
export function commandHasMoved(action: ActionDefinition, access: Access): boolean {
  if (!commandsMovedToApp(access)) return false;
  const target = HINT_OF[action.id] ? getAction(HINT_OF[action.id]) : action;
  return !STAYS_A_COMMAND.has(target.id) && hasMovedToApp(target, access) && isAllowed(target, access);
}

export function menuActions(access: Access, section: SectionId): ActionDefinition[] {
  if (!menuMovedToApp(access)) return visibleActions(access, section);
  const left = visibleActions(access).filter((action) => !hasMovedToApp(action, access));
  // With people moved, the deal analysis is all that is left beside them; it
  // is a report, and the app lists it there too.
  const own = left.filter((action) => action.section === section && action.id !== "analyze_deal");
  return section === "reports" ? [...own, ...left.filter((action) => action.id === "analyze_deal")] : own;
}

/** Whether the app has taken over a part of this section, or all of it. */
export function sectionHasMoved(access: Access, section: SectionId): boolean {
  return visibleActions(access, section).some((action) => hasMovedToApp(action, access));
}

export const OPEN_APP_LABEL = "Ilovani ochish";

/**
 * Opens the app from a message. Inline on purpose: a reply-keyboard button
 * starts a Mini App without the signed data it logs in with.
 */
export function appInlineButton(text: string): TelegramBot.InlineKeyboardButton | null {
  const url = webAppUrl();
  return url ? { text, web_app: { url } } : null;
}
