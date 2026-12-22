import type TelegramBot from "node-telegram-bot-api";
import type { Access } from "../bot/access";
import { needsMoreArgs, runFromCallback } from "../bot/actions/dispatch";
import { getAction } from "../bot/actions/registry";
import { confirmKeyboard, confirmText, FAILED_TEXT } from "../bot/keyboards/menuCallbacks";
import { summarizeError } from "../services/errorSummary";

/**
 * Starts a bot action from the Mini App, exactly as a tap on its inline button
 * would: questions, confirmations and the result all appear in the chat.
 */

const running = new Set<string>();

/** False when the same action is still being prepared for this user. */
export function launchAction(bot: TelegramBot, access: Access, actionId: string, arg?: string): boolean {
  const key = `${access.telegramUserId}:${actionId}:${arg ?? ""}`;
  if (running.has(key)) return false;
  running.add(key);

  // A private chat's id is the user's Telegram id.
  const userId = Number(access.telegramUserId);
  void start(bot, access, userId, actionId, arg)
    .catch(async (error) => {
      console.error(`[MiniApp] action ${actionId} failed:`, summarizeError(error));
      await bot.sendMessage(userId, FAILED_TEXT).catch(() => {});
    })
    .finally(() => running.delete(key));
  return true;
}

async function start(bot: TelegramBot, access: Access, userId: number, actionId: string, arg?: string): Promise<void> {
  const action = getAction(actionId);
  const args = arg === undefined ? [] : (action.decodeArg ? action.decodeArg(arg) : [arg]);

  if (action.dangerous && !needsMoreArgs(action, args)) {
    const label = action.confirmLabel ? action.confirmLabel(args) : arg;
    await bot.sendMessage(userId, confirmText(action, label), { parse_mode: "HTML", reply_markup: confirmKeyboard(action, arg) });
    return;
  }

  await runFromCallback(bot, actionId, {
    chatId: userId,
    userId,
    telegramUserId: access.telegramUserId,
    access,
    args,
    // Action bodies written for commands read the chat and the user from here.
    message: {
      message_id: 0,
      date: Math.floor(Date.now() / 1000),
      chat: { id: userId, type: "private" },
      from: { id: userId, is_bot: false, first_name: "" },
    },
  });
}
