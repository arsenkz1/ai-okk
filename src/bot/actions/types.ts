import type TelegramBot from "node-telegram-bot-api";
import type { Access, BotRole } from "../access";
import type { PendingInputKind, PendingInputService } from "../pendingInput";

/**
 * One bot action, whatever triggers it.
 *
 * A command, a reply-keyboard button and an inline button all end in the same
 * `run`. The definition carries everything the menus and `/help` need, so a
 * command and its button can never drift apart.
 */

export type SectionId = "reports" | "ai" | "team" | "company" | "phoenix" | "attendance" | "users" | "sync" | "help";

export type ActionSource = "command" | "button" | "callback" | "input";

export interface ActionContext {
  bot: TelegramBot;
  chatId: number;
  userId: number;
  telegramUserId: string;
  access: Access;
  /** Command capture groups, button payload or callback argument, trimmed. */
  args: string[];
  source: ActionSource;
  /** The triggering message; absent for callbacks whose message is gone. */
  message?: TelegramBot.Message;
  /** Where a question to the user is remembered. */
  pending: PendingInputService;
}

/** The one value an action asks for when a button starts it without arguments. */
export interface ActionInput {
  kind: PendingInputKind;
  prompt: string;
}

/** Several buttons for one action, each passing its own argument. */
export interface ActionVariant {
  label: string;
  arg?: string;
}

export interface MenuCommand {
  /** Command name without the slash: lowercase letters, digits, underscores. */
  command: string;
  description: string;
}

export interface ActionCommand {
  pattern: RegExp;
  /** How it is typed, for `/help`: `/set_plan <amo_id> <summa>`. */
  usage: string;
  description: string;
  /**
   * Entries for Telegram's "/" menu when one pattern answers several commands
   * (`/ask_kun`, `/rating_off`). Defaults to the first word of `usage`.
   */
  menu?: MenuCommand[];
}

export interface ActionDefinition {
  /** Stable identifier; for commands it is the command name without the slash. */
  id: string;
  section: SectionId;
  /**
   * Roles that may run it. Every active linked manager holds `manager`, so
   * `["admin", "manager"]` means "anyone linked, plus admins". An empty list
   * means no check at all (usage hints).
   */
  roles: BotRole[];
  /** Button caption. */
  label: string;
  command?: ActionCommand;
  /** Stays a command; never placed on a keyboard. */
  commandOnly?: boolean;
  /** Feature switch: while it returns false the action exists for nobody. */
  enabled?: () => boolean;
  /** Left out of `/help`: usage hints and entry points reached from elsewhere. */
  helpHidden?: boolean;
  /** Needs a yes/no confirmation before `run` when triggered from a button. */
  dangerous?: boolean;
  /**
   * Denial text for a caller without the role; a function may pick it from
   * the caller's state. Otherwise the text is chosen by link state.
   */
  denyText?: string | ((access: Access) => string);
  /** Asked when a button triggers the action without its argument. */
  input?: ActionInput;
  /** Rendered instead of the single label inside a section keyboard. */
  variants?: ActionVariant[];
  /** Hides the button inside a section keyboard when false; commands are unaffected. */
  showWhen?: (ctx: { userId: number; access: Access }) => boolean | Promise<boolean>;
  /** Position inside the section keyboard; lower first, ties keep definition order. Default 100. */
  order?: number;
  /**
   * Gathers arguments from buttons step by step. Called for every trigger
   * that is not a command: returns "waiting" after asking the next question,
   * "done" when `run` may proceed with `ctx.args`.
   */
  collect?: (ctx: ActionContext) => Promise<"done" | "waiting">;
  /** Unpacks one callback argument into several command arguments. */
  decodeArg?: (arg: string) => string[];
  /** Human text for the confirmation of a dangerous action, from its arguments. */
  confirmLabel?: (args: string[]) => string;
  run(ctx: ActionContext): Promise<void>;
}
