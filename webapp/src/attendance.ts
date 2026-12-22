/** Mirrors src/services/attendance.ts and attendanceStore.ts. */

export type DayStatus = "on_time" | "late" | "absent" | "waiting" | "planned" | "off" | "unscheduled";

export interface Shift {
  start: number;
  end: number;
}

export type WeekSchedule = Array<Shift | null>;

export interface Day {
  managerId: number;
  date: string;
  status: DayStatus;
  shift: Shift | null;
  lateMinutes: number | null;
  arrivedAt: string | null;
  source: "live" | "point" | "app" | "admin" | null;
  office: string | null;
  distanceMeters: number | null;
}

export interface Person {
  id: number;
  name: string;
  teamId: number | null;
  team: string | null;
  linked: boolean;
  schedule: WeekSchedule | null;
}

export interface Office {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export interface TeamMonth {
  today: string;
  people: Person[];
  days: Day[];
  offices: Office[];
  settings: { graceMinutes: number; liveOnly: boolean };
}

export const STATUS_LABELS: Record<DayStatus, string> = {
  on_time: "Vaqtida",
  late: "Kechikdi",
  absent: "Kelmadi",
  waiting: "Kutilmoqda",
  planned: "Rejada",
  off: "Dam olish",
  unscheduled: "Jadval yo'q",
};

export const SOURCE_LABELS: Record<NonNullable<Day["source"]>, string> = {
  live: "jonli joylashuv",
  point: "oddiy joylashuv",
  app: "ilova orqali",
  admin: "administrator belgilagan",
};

export const WEEKDAYS = ["Du", "Se", "Ch", "Pa", "Ju", "Sh", "Ya"];

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Today in Tashkent, from the phone's clock. */
export const todayDate = (): string => new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
