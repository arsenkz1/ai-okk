/**
 * The rules of attendance: what a schedule is, when a location counts as
 * being at work, and what a day looks like. Pure; storage lives in
 * attendanceStore.ts.
 */

const ENABLED_VALUES = new Set(["true", "1", "yes", "on"]);

export function attendanceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ENABLED_VALUES.has((env.ATTENDANCE_ENABLED ?? "").trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// Local days. Tashkent and Almaty are both UTC+5 without daylight saving.
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = 5 * 60 * 60 * 1000;

export const localDate = (at: Date): string => new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);

/** Minutes since local midnight. */
export const localMinute = (at: Date): number => Math.floor(((at.getTime() + OFFSET_MS) % DAY_MS) / 60_000);

export const atLocal = (date: string, minute: number): Date => new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS + minute * 60_000);

export function isLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Every day of a `YYYY-MM` month. */
export function monthDates(month: string): string[] {
  const [year, number] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

/** Monday is 0. */
export const weekdayOf = (date: string): number => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export const formatMinute = (minute: number): string => (
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
);

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

/** Minutes since local midnight; shifts do not cross it. */
export interface Shift {
  start: number;
  end: number;
}

/** Monday first, null for a day off. */
export type WeekSchedule = Array<Shift | null>;

export interface ScheduleVersion {
  effectiveFrom: string;
  days: WeekSchedule;
}

/** The version in force on a date, whatever order the versions come in. */
export function scheduleOn(versions: readonly ScheduleVersion[], date: string): WeekSchedule | null {
  let current: ScheduleVersion | null = null;
  for (const version of versions) {
    if (version.effectiveFrom <= date && (!current || version.effectiveFrom > current.effectiveFrom)) current = version;
  }
  return current?.days ?? null;
}

export const shiftOn = (versions: readonly ScheduleVersion[], date: string): Shift | null => (
  scheduleOn(versions, date)?.[weekdayOf(date)] ?? null
);

// ---------------------------------------------------------------------------
// The state of one day
// ---------------------------------------------------------------------------

export type DayStatus =
  /** Arrived within the grace period, or on a day without a shift. */
  | "on_time"
  | "late"
  /** The shift is on, the grace period is over, no arrival. */
  | "absent"
  /** Today, before the grace period is over. */
  | "waiting"
  | "planned"
  | "off"
  /** Nobody set a schedule for this day. */
  | "unscheduled";

export interface DayInput {
  date: string;
  now: Date;
  versions: readonly ScheduleVersion[];
  dayOff: boolean;
  arrivedAt: Date | null;
  graceMinutes: number;
}

export interface DayState {
  status: DayStatus;
  shift: Shift | null;
  /** Whole minutes after the start of the shift; only for `late`. */
  lateMinutes: number | null;
}

export function dayState({ date, now, versions, dayOff, arrivedAt, graceMinutes }: DayInput): DayState {
  const shift = dayOff ? null : shiftOn(versions, date);
  if (arrivedAt) {
    const late = shift ? localMinute(arrivedAt) - shift.start : 0;
    return late > graceMinutes
      ? { status: "late", shift, lateMinutes: late }
      : { status: "on_time", shift, lateMinutes: null };
  }
  if (!shift) return { status: dayOff || scheduleOn(versions, date) ? "off" : "unscheduled", shift, lateMinutes: null };
  const today = localDate(now);
  if (date > today) return { status: "planned", shift, lateMinutes: null };
  const waiting = date === today && localMinute(now) <= shift.start + graceMinutes;
  return { status: waiting ? "waiting" : "absent", shift, lateMinutes: null };
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface Office extends GeoPoint {
  id: number;
  name: string;
  radiusMeters: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

export function distanceMeters(from: GeoPoint, to: GeoPoint): number {
  const rad = (degrees: number): number => (degrees * Math.PI) / 180;
  const dLat = rad(to.latitude - from.latitude);
  const dLon = rad(to.longitude - from.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(from.latitude)) * Math.cos(rad(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The office the point is in, or the one it is closest to being in. */
export function nearestOffice(point: GeoPoint, offices: readonly Office[]): { office: Office; distance: number; inside: boolean } | null {
  let best: { office: Office; distance: number; inside: boolean } | null = null;
  for (const office of offices) {
    const distance = Math.round(distanceMeters(point, office));
    const beyond = distance - office.radiusMeters;
    if (!best || beyond < best.distance - best.office.radiusMeters) best = { office, distance, inside: beyond <= 0 };
  }
  return best;
}

export const formatDistance = (meters: number): string => (
  meters >= 1000 ? `${(meters / 1000).toFixed(1).replace(".", ",")} km` : `${meters} m`
);
