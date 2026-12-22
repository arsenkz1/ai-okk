import type TelegramBot from "node-telegram-bot-api";
import type { Access } from "../bot/access";
import { summarizeError } from "../services/errorSummary";
import { webAppEnabledFor, webAppUrl } from "./config";

/**
 * The button next to the message field that opens the Mini App. Without
 * access to the app the chat gets Telegram's default button back, which is
 * how the rollout is undone.
 */

export const APP_BUTTON_TEXT = "Ilova";

type MenuButtonBot = Pick<TelegramBot, "setChatMenuButton">;

export function appMenuButton(access: Access, env: NodeJS.ProcessEnv = process.env): TelegramBot.MenuButton {
  const url = webAppUrl(env);
  if (!url || !webAppEnabledFor(access, env)) return { type: "default" };
  return { type: "web_app", text: APP_BUTTON_TEXT, web_app: { url } };
}

/** Never throws: the button is a courtesy, like the command menu. */
export async function syncAppMenuButton(bot: MenuButtonBot, chatId: number, access: Access): Promise<boolean> {
  try {
    await bot.setChatMenuButton({
      chat_id: chatId,
      // The library sends this form field as is; Telegram expects JSON.
      menu_button: JSON.stringify(appMenuButton(access)) as unknown as TelegramBot.MenuButton,
    });
    return true;
  } catch (error) {
    console.warn(`[MiniApp] menu button failed for chat ${chatId}:`, summarizeError(error));
    return false;
  }
}
