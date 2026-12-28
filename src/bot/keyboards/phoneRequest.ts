import type TelegramBot from "node-telegram-bot-api";

export const SEND_PHONE_LABEL = "Telefon raqamni yuborish";

/** Telegram asks for consent and sends the account's own number. Private chats only. */
export const phoneRequestMarkup = (): TelegramBot.ReplyKeyboardMarkup => ({
  keyboard: [[{ text: SEND_PHONE_LABEL, request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
});
