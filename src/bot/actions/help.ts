import { hasRole, type Access } from "../access";
import { awaitingCode } from "../state";
import { syncCommandMenu } from "../commandMenu";
import { commandsMovedToApp, menuMovedToApp } from "../../miniapp/config";
import { APP_BUTTON_TEXT } from "../../miniapp/menuButton";
import { phoneLoginEnabled } from "../../services/phoneLogin";
import { sendAppMenu } from "../keyboards/appMenu";
import { keyboardsEnabledFor, mainMenuMarkup, mainMenuSections } from "../keyboards/mainMenu";
import { commandHasMoved, hasMovedToApp } from "../keyboards/menuActions";
import { phoneRequestMarkup, SEND_PHONE_LABEL } from "../keyboards/phoneRequest";
import { allActions, defineAction, isAllowed, visibleActions } from "./registry";
import type { ActionDefinition } from "./types";

/**
 * /start and /help. Help is generated from the action registry; the start
 * greeting adapts to whether the keyboard is on.
 */

export const UNLINKED_HELP_TEXT = "Botga kirish uchun /start kiriting va ko'rsatmalarni bajaring.";
export const COMMAND_ONLY_HEADER = "Faqat buyruq bilan:";
export const KEYBOARD_HINT = "Pastdagi menyu tugmalari shu buyruqlarni ochadi.";
export const APP_MARK = " (ilovada)";
export const APP_HINT = `«ilovada» deb belgilanganlari «${APP_BUTTON_TEXT}» tugmasida ham bor.`;
export const START_APP_HINT = `Qolgan bo'limlar «${APP_BUTTON_TEXT}» tugmasida, xabar yozish maydoni yonida.`;

export function helpHeader(access: Access): string {
  if (access.isAdmin) return "🔑 Administrator buyruqlari";
  if (hasRole(access, "rop")) return "📈 ROP buyruqlari";
  if (hasRole(access, "teamlead")) return "👥 TeamLead buyruqlari";
  return "📋 Mavjud buyruqlar";
}

function buttonNames(action: ActionDefinition): string {
  return action.variants?.length ? action.variants.map((variant) => variant.label).join(", ") : action.label;
}

/** `/cmd - description` for each command the action answers to, and where else to find it. */
export function commandLines(action: ActionDefinition, keyboards: boolean, inApp = false): string[] {
  const command = action.command;
  if (!command) return [];
  const lines = command.menu
    ? command.menu.map((entry) => `/${entry.command} - ${entry.description}`)
    : [`${command.usage} - ${command.description}`];
  if (inApp) return lines.map((line) => line + APP_MARK);
  if (keyboards && !action.commandOnly) lines[0] += ` (tugma: ${buttonNames(action)})`;
  return lines;
}

/**
 * Help is built from the registry, so it lists exactly what this user may
 * run: sections with their commands, then the commands that have no button.
 */
export function helpTextFor(access: Access, keyboards: boolean = keyboardsEnabledFor(access)): string {
  if (access.roles.size === 0) return UNLINKED_HELP_TEXT;

  const lines: string[] = [helpHeader(access), ""];
  const moved = keyboards && menuMovedToApp(access);
  const hints = [
    ...(keyboards ? [KEYBOARD_HINT] : []),
    // Commands that are gone are not listed, so there is nothing to mark.
    ...(commandsMovedToApp(access) ? [START_APP_HINT] : moved ? [APP_HINT] : []),
  ];
  if (hints.length > 0) lines.push(...hints, "");

  for (const section of mainMenuSections(access)) {
    const actions = visibleActions(access, section.id).filter((action) => action.command && !action.helpHidden && !commandHasMoved(action, access));
    if (actions.length === 0) continue;
    lines.push(`${section.label}:`);
    for (const action of actions) {
      // A conditional button has no section left to appear in: only its command is named.
      const hasButton = keyboards && !(moved && action.showWhen);
      lines.push(...commandLines(action, hasButton, moved && hasMovedToApp(action, access)));
    }
    lines.push("");
  }

  const commandOnly = allActions().filter((action) => (
    action.commandOnly && action.command && !action.helpHidden && isAllowed(action, access) && !commandHasMoved(action, access)
  ));
  if (commandOnly.length > 0) {
    lines.push(COMMAND_ONLY_HEADER);
    for (const action of commandOnly) lines.push(...commandLines(action, false));
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export const START_ADMIN_TEXT = `👋 Salom, Admin!\n\nBarcha buyruqlarni ko'rish uchun /help kiriting.`;
export const START_CODE_PROMPT_TEXT =
  "Salom!\n\nBoshlash uchun 6 xonali kodni kiriting.\nUni menejerlar jadvalidan topishingiz mumkin (rahbaringizdan so'rang).";
export const START_PHONE_PROMPT_TEXT =
  `Salom!\n\nKirish uchun pastdagi «${SEND_PHONE_LABEL}» tugmasini bosing.\n\n6 xonali kodingiz bo'lsa, uni shu yerga yozsangiz ham bo'ladi.`;

export function startManagerText(name: string, keyboards: boolean, menuInApp = false): string {
  // With the keyboard on screen the greeting points at it; without it the
  // historical command list stays.
  if (keyboards) return `👋 Salom, ${name}!\n\nPastdagi menyudan kerakli bo'limni tanlang.\n${menuInApp ? `${START_APP_HINT}\n` : ""}Barcha buyruqlar: /help`;
  return (
    `👋 Salom, ${name}!\n\n` +
    `📊 Hisobotlar:\n` +
    `/report — bugun\n` +
    `/week — hafta\n` +
    `/month — oy\n` +
    `/period — ixtiyoriy davr\n\n` +
    `🤖 AI-murabbiy:\n` +
    `/ask — so'nggi 30 kun\n` +
    `/ask_kun — faqat bugun\n` +
    `/ask_hafta — 7 kun\n` +
    `/ask_oy — joriy oy\n\n` +
    `📋 Boshqa:\n` +
    `/errors — mening tez-tez xatolarim`
  );
}

/**
 * A linked manager (active or not) is greeted by name; an administrator
 * without a link gets the admin greeting; anyone else is asked for their
 * phone number or a code.
 */
export function startReply(
  access: Access,
  keyboards: boolean = keyboardsEnabledFor(access),
  byPhone: boolean = phoneLoginEnabled(),
): { text: string; awaitCode: boolean } {
  const menuInApp = keyboards && menuMovedToApp(access);
  if (access.manager) return { text: startManagerText(access.manager.name, keyboards, menuInApp), awaitCode: false };
  if (access.isAdmin) return { text: menuInApp ? `${START_ADMIN_TEXT}\n${START_APP_HINT}` : START_ADMIN_TEXT, awaitCode: false };
  return { text: byPhone ? START_PHONE_PROMPT_TEXT : START_CODE_PROMPT_TEXT, awaitCode: true };
}

defineAction({
  id: "start", section: "help", roles: [], label: "Start", commandOnly: true, helpHidden: true,
  command: { pattern: /\/start$/, usage: "/start", description: "boshlash va kirish" },
  async run(ctx) {
    // Telegram shares a number only in a private chat; its id is the user's.
    const byPhone = phoneLoginEnabled() && ctx.chatId === ctx.userId;
    const reply = startReply(ctx.access, undefined, byPhone);
    if (reply.awaitCode) awaitingCode.add(ctx.userId);
    await sendAppMenu(ctx.bot, ctx.chatId, ctx.access);
    await ctx.bot.sendMessage(ctx.chatId, reply.text, { reply_markup: reply.awaitCode && byPhone ? phoneRequestMarkup() : mainMenuMarkup(ctx.access) });
    await syncCommandMenu(ctx.bot, ctx.chatId, ctx.access);
  },
});

defineAction({
  id: "help", section: "help", roles: [], label: "Buyruqlar ro'yxati",
  command: { pattern: /\/help$/, usage: "/help", description: "buyruqlar ro'yxati" },
  async run(ctx) {
    await ctx.bot.sendMessage(ctx.chatId, helpTextFor(ctx.access));
  },
});
