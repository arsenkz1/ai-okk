import { prisma } from "../config/database";
import {
  atLocal,
  dayState,
  localDate,
  localMinute,
  nearestOffice,
  scheduleOn,
  shiftOn,
  type DayState,
  type GeoPoint,
  type Office,
  type ScheduleVersion,
  type Shift,
  type WeekSchedule,
} from "./attendance";
import { formatManagerDisplayName } from "./managerDisplayName";

/** Reads and writes of attendance. Every rule about them is in attendance.ts. */

type Database = Pick<
  typeof prisma,
  | "attendanceOffice" | "attendanceSchedule" | "attendanceCheckIn" | "attendanceDayOff"
  | "attendanceReminder" | "attendanceSetting" | "manager" | "$transaction"
>;

/** How the arrival was confirmed. `point` is an ordinary location message, which can also be picked on the map. */
export type CheckInSource = "live" | "point" | "app" | "admin";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface AttendanceSettings {
  /** After this many minutes an arrival is late, and a missing one is reminded about. */
  graceMinutes: number;
  /** Ordinary location messages are refused; live location and the app remain. */
  liveOnly: boolean;
}

export const DEFAULT_GRACE_MINUTES = 10;
export const MAX_GRACE_MINUTES = 120;

export async function loadSettings(database: Database = prisma): Promise<AttendanceSettings> {
  const rows = await database.attendanceSetting.findMany();
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const grace = Number(values.get("grace_minutes") ?? DEFAULT_GRACE_MINUTES);
  return {
    graceMinutes: Number.isInteger(grace) && grace >= 0 && grace <= MAX_GRACE_MINUTES ? grace : DEFAULT_GRACE_MINUTES,
    liveOnly: values.get("live_only") === "1",
  };
}

export async function saveSettings(settings: AttendanceSettings, database: Database = prisma): Promise<void> {
  const rows = { grace_minutes: String(settings.graceMinutes), live_only: settings.liveOnly ? "1" : "0" };
  for (const [key, value] of Object.entries(rows)) {
    await database.attendanceSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
}

// ---------------------------------------------------------------------------
// Offices
// ---------------------------------------------------------------------------

export async function listOffices(database: Database = prisma): Promise<Office[]> {
  return database.attendanceOffice.findMany({
    orderBy: { id: "asc" },
    select: { id: true, name: true, latitude: true, longitude: true, radiusMeters: true },
  });
}

export async function addOffice(office: Omit<Office, "id">, database: Database = prisma): Promise<void> {
  await database.attendanceOffice.create({ data: office });
}

/** False when there is no such office. */
export async function updateOffice({ id, ...office }: Office, database: Database = prisma): Promise<boolean> {
  const { count } = await database.attendanceOffice.updateMany({ where: { id }, data: office });
  return count > 0;
}

export async function removeOffice(id: number, database: Database = prisma): Promise<void> {
  await database.attendanceOffice.deleteMany({ where: { id } });
}

// ---------------------------------------------------------------------------
// Arrival
// ---------------------------------------------------------------------------

export type CheckInResult =
  | { kind: "accepted" | "already"; arrivedAt: Date; state: DayState }
  | { kind: "too_far"; office: Office; distance: number }
  | { kind: "no_office" };

async function loadVersions(managerIds: readonly number[], until: string, database: Database): Promise<Map<number, ScheduleVersion[]>> {
  const rows = await database.attendanceSchedule.findMany({
    where: { managerId: { in: [...managerIds] }, effectiveFrom: { lte: until } },
    select: { managerId: true, effectiveFrom: true, days: true },
  });
  const versions = new Map<number, ScheduleVersion[]>();
  for (const row of rows) {
    const list = versions.get(row.managerId) ?? [];
    list.push({ effectiveFrom: row.effectiveFrom, days: row.days as unknown as WeekSchedule });
    versions.set(row.managerId, list);
  }
  return versions;
}

/** Records the first arrival of the day; a later one never moves it. */
export async function checkIn(
  input: { managerId: number; point: GeoPoint; source: Exclude<CheckInSource, "admin">; at: Date },
  database: Database = prisma,
): Promise<CheckInResult> {
  const { managerId, point, source, at } = input;
  const date = localDate(at);
  const key = { managerId_date: { managerId, date } };

  let kind: "accepted" | "already" = "already";
  let saved = await database.attendanceCheckIn.findUnique({ where: key });
  if (!saved) {
    const place = nearestOffice(point, await listOffices(database));
    if (!place) return { kind: "no_office" };
    if (!place.inside) return { kind: "too_far", office: place.office, distance: place.distance };
    // Two messages at once: the unique day decides, the loser reads the winner.
    const { count } = await database.attendanceCheckIn.createMany({
      data: [{ managerId, date, arrivedAt: at, source, officeId: place.office.id, distanceMeters: place.distance, sheetStatus: "pending" }],
      skipDuplicates: true,
    });
    if (count > 0) kind = "accepted";
    saved = await database.attendanceCheckIn.findUniqueOrThrow({ where: key });
  }

  const [versions, dayOff, { graceMinutes }] = await Promise.all([
    loadVersions([managerId], date, database),
    database.attendanceDayOff.findUnique({ where: key }),
    loadSettings(database),
  ]);
  const state = dayState({
    date, now: at, versions: versions.get(managerId) ?? [], dayOff: dayOff !== null, arrivedAt: saved.arrivedAt, graceMinutes,
  });
  return { kind, arrivedAt: saved.arrivedAt, state };
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

export interface AttendanceDay {
  managerId: number;
  date: string;
  status: DayState["status"];
  shift: Shift | null;
  lateMinutes: number | null;
  arrivedAt: string | null;
  source: CheckInSource | null;
  office: string | null;
  distanceMeters: number | null;
}

export async function loadDays(
  managerIds: readonly number[],
  dates: readonly string[],
  now: Date,
  database: Database = prisma,
): Promise<AttendanceDay[]> {
  if (managerIds.length === 0 || dates.length === 0) return [];
  const range = { gte: dates[0], lte: dates[dates.length - 1] };
  const where = { managerId: { in: [...managerIds] }, date: range };
  const [versions, checkIns, daysOff, { graceMinutes }] = await Promise.all([
    loadVersions(managerIds, range.lte, database),
    database.attendanceCheckIn.findMany({ where, include: { office: { select: { name: true } } } }),
    database.attendanceDayOff.findMany({ where }),
    loadSettings(database),
  ]);
  const keyOf = (managerId: number, date: string): string => `${managerId}:${date}`;
  const arrivals = new Map(checkIns.map((row) => [keyOf(row.managerId, row.date), row]));
  const off = new Set(daysOff.map((row) => keyOf(row.managerId, row.date)));

  return managerIds.flatMap((managerId) => dates.map((date) => {
    const arrival = arrivals.get(keyOf(managerId, date));
    const state = dayState({
      date, now, versions: versions.get(managerId) ?? [], dayOff: off.has(keyOf(managerId, date)),
      arrivedAt: arrival?.arrivedAt ?? null, graceMinutes,
    });
    return {
      managerId,
      date,
      ...state,
      arrivedAt: arrival?.arrivedAt.toISOString() ?? null,
      source: (arrival?.source as CheckInSource | undefined) ?? null,
      office: arrival?.office?.name ?? null,
      distanceMeters: arrival?.distanceMeters ?? null,
    };
  }));
}

// ---------------------------------------------------------------------------
// People and their schedules
// ---------------------------------------------------------------------------

export interface AttendancePerson {
  id: number;
  name: string;
  teamId: number | null;
  team: string | null;
  /** Without a linked Telegram there is nobody to remind. */
  linked: boolean;
  schedule: WeekSchedule | null;
}

export async function loadPeople(today: string, database: Database = prisma): Promise<AttendancePerson[]> {
  const managers = await database.manager.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, teamId: true, team: { select: { name: true } },
      telegramLinks: { where: { status: "used", telegramUserId: { not: null } }, select: { id: true } },
    },
  });
  const versions = await loadVersions(managers.map((manager) => manager.id), today, database);
  return managers.map((manager) => ({
    id: manager.id,
    name: formatManagerDisplayName(manager.name),
    teamId: manager.teamId,
    team: manager.team?.name ?? null,
    linked: manager.telegramLinks.length > 0,
    schedule: scheduleOn(versions.get(manager.id) ?? [], today),
  }));
}

export async function saveSchedule(
  input: { managerIds: readonly number[]; effectiveFrom: string; days: WeekSchedule; setBy: string },
  database: Database = prisma,
): Promise<void> {
  const { managerIds, effectiveFrom, setBy } = input;
  const days = input.days as unknown as object;
  // Versions planned for later would silently undo the one being saved.
  await database.$transaction([
    database.attendanceSchedule.deleteMany({
      where: { managerId: { in: [...managerIds] }, effectiveFrom: { gte: effectiveFrom } },
    }),
    database.attendanceSchedule.createMany({
      data: [...new Set(managerIds)].map((managerId) => ({ managerId, effectiveFrom, days, setByTelegramUserId: setBy })),
    }),
  ]);
}

export type DayMark = { mark: "off" } | { mark: "came"; minute: number } | { mark: "clear" };

/** An administrator's correction of one day replaces whatever was there. */
export async function markDay(
  input: { managerId: number; date: string; setBy: string } & DayMark,
  database: Database = prisma,
): Promise<void> {
  const { managerId, date, setBy } = input;
  await database.$transaction([
    database.attendanceDayOff.deleteMany({ where: { managerId, date } }),
    database.attendanceCheckIn.deleteMany({ where: { managerId, date } }),
    ...(input.mark === "off"
      ? [database.attendanceDayOff.create({ data: { managerId, date, setByTelegramUserId: setBy } })]
      : []),
    ...(input.mark === "came"
      ? [database.attendanceCheckIn.create({
        data: { managerId, date, arrivedAt: atLocal(date, input.minute), source: "admin", setByTelegramUserId: setBy },
      })]
      : []),
  ]);
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export interface DueReminder {
  managerId: number;
  telegramUserId: string;
  shift: Shift;
}

/** Managers whose shift is on, whose grace period is over and who sent nothing. */
export async function findDueReminders(now: Date, database: Database = prisma): Promise<DueReminder[]> {
  const date = localDate(now);
  const minute = localMinute(now);
  const managers = await database.manager.findMany({
    where: {
      isActive: true,
      attendanceSchedules: { some: { effectiveFrom: { lte: date } } },
      attendanceCheckIns: { none: { date } },
      attendanceDaysOff: { none: { date } },
      attendanceReminders: { none: { date } },
    },
    select: { id: true, telegramLinks: { where: { status: "used", telegramUserId: { not: null } }, select: { telegramUserId: true } } },
  });
  if (managers.length === 0) return [];
  const [versions, { graceMinutes }] = await Promise.all([
    loadVersions(managers.map((manager) => manager.id), date, database),
    loadSettings(database),
  ]);
  return managers.flatMap(({ id, telegramLinks }) => {
    const shift = shiftOn(versions.get(id) ?? [], date);
    const telegramUserId = telegramLinks[0]?.telegramUserId;
    if (!shift || !telegramUserId || minute <= shift.start + graceMinutes || minute >= shift.end) return [];
    return [{ managerId: id, telegramUserId, shift }];
  });
}

/** True for exactly one caller a day per manager. */
export async function claimReminder(managerId: number, now: Date, database: Database = prisma): Promise<boolean> {
  const { count } = await database.attendanceReminder.createMany({
    data: [{ managerId, date: localDate(now) }],
    skipDuplicates: true,
  });
  return count > 0;
}
