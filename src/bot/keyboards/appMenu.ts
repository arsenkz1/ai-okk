import type TelegramBot from "node-telegram-bot-api";
import { webAppEnabledFor, webAppUrl } from "../../miniapp/config";
import type { AppScreen } from "../../miniapp/profile";
import { summarizeError } from "../../services/errorSummary";
import type { Access } from "../access";
import { OPEN_APP_LABEL } from "./menuActions";

/**
 * The menu under a message: a button for each screen of the app this person
 * has. It travels on its own, as one message cannot carry both inline buttons
 * and the reply keyboard.
 */

export const APP_MENU_TEXT = "Interaktiv menyu\n\nKerakli bo'limni tanlang, u ilovada ochiladi.";

/** What people open every day comes first. */
const SCREENS: ReadonlyArray<[AppScreen, string]> = [
  ["attendance", "Mening davomatim"],
  ["salary", "Maosh"],
  ["calls", "Qo'ng'iroqlar"],
  ["coach", "AI-murabbiy"],
  ["rating", "Reyting"],
  ["plans", "Rejalar"],
  ["people", "Xodimlar"],
  ["team_attendance", "Davomat"],
  ["phoenix", "Feniks"],
];

/** Read by webapp/src/App.tsx. */
export function screenUrl(base: string, screen: AppScreen): string {
  const url = new URL(base);
  url.searchParams.set("screen", screen);
  return url.toString();
}

export function buildAppMenu(url: string, screens: readonly AppScreen[]): TelegramBot.InlineKeyboardMarkup {
  const buttons = SCREENS.filter(([screen]) => screens.includes(screen))
    .map(([screen, text]) => ({ text, web_app: { url: screenUrl(url, screen) } }));
  const rows: TelegramBot.InlineKeyboardButton[][] = [[{ text: OPEN_APP_LABEL, web_app: { url } }]];
  for (let index = 0; index < buttons.length; index += 2) rows.push(buttons.slice(index, index + 2));
  return { inline_keyboard: rows };
}

/** Only for those the app is open to. Never throws: the bot answers without it too. */
export async function sendAppMenu(bot: Pick<TelegramBot, "sendMessage">, chatId: number, access: Access): Promise<boolean> {
  const url = webAppUrl();
  // Telegram allows such buttons in private chats only; there the chat is the user.
  if (!url || !webAppEnabledFor(access) || String(chatId) !== access.telegramUserId) return false;
  try {
    // Imported here: the profile is built from the registry the actions are still filling.
    const { buildProfile } = await import("../../miniapp/profile");
    await bot.sendMessage(chatId, APP_MENU_TEXT, { reply_markup: buildAppMenu(url, buildProfile(access, "").screens) });
    return true;
  } catch (error) {
    console.warn(`[AppMenu] send failed for chat ${chatId}:`, summarizeError(error));
    return false;
  }
}
