const MONTHS = [
  "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
  "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
];

export const monthName = (month: number): string => MONTHS[month - 1] ?? "";

/** Written out by hand: many phones have no Uzbek data in `Intl`. */
export const formatNumber = (value: number): string => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

/** Short sums for tiles: 48,2 mln; 1,24 mlrd. */
export function formatMoney(amount: number): string {
  const short = (value: number, digits: number, unit: string) => (
    `${value.toFixed(digits).replace(/\.?0+$/, "").replace(".", ",")}\u00a0${unit}`
  );
  // 999,95 mln would round up to "1000 mln".
  if (amount >= 999_950_000) return short(amount / 1e9, 2, "mlrd");
  if (amount >= 1e6) return short(amount / 1e6, 1, "mln");
  return formatNumber(amount);
}

/** Number and unit pairs, largest first. From 100 hours on minutes say nothing. */
export function talkTimeParts(seconds: number): Array<[value: string, unit: string]> {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours >= 100) return [[formatNumber(hours), "soat"]];
  return hours > 0 ? [[String(hours), "soat"], [String(minutes), "daq"]] : [[String(minutes), "daq"]];
}

/** Tashkent time, whatever the phone is set to: UTC+5, no daylight saving. */
const local = (iso: string): string => new Date(Date.parse(iso) + 5 * 60 * 60 * 1000).toISOString();

export const formatTime = (iso: string): string => local(iso).slice(11, 16);

/** 2026-12-22 → "22 dekabr" */
export const formatDay = (date: string): string => `${Number(date.slice(8, 10))} ${monthName(Number(date.slice(5, 7))).toLowerCase()}`;

export const formatDateTime = (iso: string): string => `${formatDay(local(iso))}, ${formatTime(iso)}`;

export const formatMinute = (minute: number): string => (
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
);

/** "09:30" → 570; null while the field is incomplete. */
export function parseMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export const formatDistance = (meters: number): string => (
  meters >= 1000 ? `${(meters / 1000).toFixed(1).replace(".", ",")} km` : `${meters} m`
);

export const formatCallLength = (seconds: number): string => (
  seconds < 60 ? `${seconds} soniya` : `${Math.round(seconds / 60)} daq`
);
