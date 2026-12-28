import { ApiError, type ErrorCode } from "./api";

export type Remedy = "retry" | "close" | "none";

export const ERRORS: Record<ErrorCode, { title: string; text: string; remedy: Remedy }> = {
  outside_telegram: {
    title: "Ilovani Telegram orqali oching",
    text: "Bu sahifa faqat bot ichida ishlaydi. Botga kiring va xabar yozish maydoni yonidagi «Ilova» tugmasini bosing.",
    remedy: "none",
  },
  not_linked: {
    title: "Hisobingiz hali ulanmagan",
    text: "Botda /start ni bosing va telefon raqamingizni yoki administrator bergan kodni yuboring. Keyin ilovani qayta oching.",
    remedy: "close",
  },
  deactivated: {
    title: "Hisobingiz faol emas",
    text: "Kirish huquqini tiklash uchun administratorga murojaat qiling.",
    remedy: "close",
  },
  disabled: {
    title: "Ilova siz uchun hali ochilmagan",
    text: "Barcha amallar avvalgidek botda ishlaydi.",
    remedy: "close",
  },
  expired: {
    title: "Ilovani qayta oching",
    text: "Ilova uzoq vaqt ochiq turgani uchun kirish muddati tugadi. Uni yoping va botdan yana oching.",
    remedy: "close",
  },
  unauthorized: {
    title: "Kirish tasdiqlanmadi",
    text: "Ilovani yoping va botdagi «Ilova» tugmasi orqali yana oching.",
    remedy: "close",
  },
  network: {
    title: "Server bilan aloqa yo'q",
    text: "Internet aloqasini tekshiring va qayta urinib ko'ring.",
    remedy: "retry",
  },
  internal: {
    title: "Ma'lumot yuklanmadi",
    text: "Xatolik bizning tomonda. Birozdan keyin qayta urinib ko'ring.",
    remedy: "retry",
  },
  amo_unavailable: {
    title: "amoCRM javob bermadi",
    text: "Birozdan keyin qayta urinib ko'ring.",
    remedy: "retry",
  },
  ai_unavailable: {
    title: "AI hozir javob bermadi",
    text: "Birozdan keyin qayta yuboring.",
    remedy: "retry",
  },
  sheet_unavailable: {
    title: "Davomat jadvali javob bermadi",
    text: "Birozdan keyin qayta urinib ko'ring. Takrorlansa, API kaliti va manzilini tekshiring.",
    remedy: "retry",
  },
  busy: {
    title: "Oldingi savolga javob yozilmoqda",
    text: "Bir daqiqadan keyin qayta yuboring.",
    remedy: "retry",
  },
  forbidden: {
    title: "Ruxsat yo'q",
    text: "Bu amal uchun huquqingiz yetarli emas.",
    remedy: "close",
  },
  invalid: {
    title: "Ma'lumot noto'g'ri",
    text: "Kiritilgan qiymatlarni tekshiring.",
    remedy: "retry",
  },
  taken: {
    title: "Bu raqam band",
    text: "amoCRM ID yoki ichki raqam boshqa xodimga yozilgan. Avval o'sha xodimdan olib tashlang.",
    remedy: "retry",
  },
  in_use: {
    title: "O'chirib bo'lmaydi",
    text: "Bu xodimning qo'ng'iroqlari, rejalari yoki sotuvlari bor, hisobotlar buziladi. O'chirish o'rniga «Ishlaydi» belgisini oling.",
    remedy: "retry",
  },
  no_deal: {
    title: "Bitim topilmadi",
    text: "amoCRM da bunday raqamli bitim yo'q. Raqamni tekshiring.",
    remedy: "retry",
  },
  not_found: {
    title: "Bo'lim topilmadi",
    text: "Ilova yangilangan bo'lishi mumkin. Uni yoping va qayta oching.",
    remedy: "close",
  },
};

export function errorText(error: unknown): string {
  const { title, text } = ERRORS[error instanceof ApiError ? error.code : "internal"] ?? ERRORS.internal;
  return `${title}. ${text}`;
}
