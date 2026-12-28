import express, { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Access } from "../bot/access";
import { canManageAttendance } from "../bot/handlers/attendance";
import { recordChange, type Change } from "../services/adminChanges";
import { attendanceEnabled, isLocalDate, localDate, monthDates } from "../services/attendance";
import * as attendanceStore from "../services/attendanceStore";
import { deliverArrivalsSoon } from "../services/staffArrivals";
import { fail } from "./errors";

/**
 * `/api/app/attendance/*`: a manager's own arrivals, and for administrators
 * and ROPs everybody's calendar, schedules and offices.
 */

export type AttendanceStore = typeof attendanceStore;

const DAY_MINUTES = 24 * 60;

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const date = z.string().refine(isLocalDate);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const id = z.number().int().positive();
const minute = z.number().int().min(0).max(DAY_MINUTES - 1);
const shift = z.object({ start: minute, end: minute }).refine(({ start, end }) => start < end);

const checkInBody = z.object({ latitude, longitude });
const scheduleBody = z.object({
  managerIds: z.array(id).min(1).max(500),
  effectiveFrom: date,
  days: z.array(shift.nullable()).length(7),
});
const dayBody = z.intersection(
  z.object({ managerId: id, date }),
  z.discriminatedUnion("mark", [
    z.object({ mark: z.literal("off") }),
    z.object({ mark: z.literal("clear") }),
    z.object({ mark: z.literal("came"), minute }),
  ]),
);
const officeBody = z.object({
  name: z.string().trim().min(1).max(60),
  latitude,
  longitude,
  radiusMeters: z.number().int().min(30).max(5_000),
});
const officeEditBody = officeBody.extend({ id });
const settingsBody = z.object({
  graceMinutes: z.number().int().min(0).max(attendanceStore.MAX_GRACE_MINUTES),
  liveOnly: z.boolean(),
});

const accessOf = (res: Response): Access => res.locals.miniApp.access as Access;

export function createAttendanceRoutes(
  options: { env: NodeJS.ProcessEnv; now: () => Date; store?: AttendanceStore; record?: typeof recordChange },
): Router {
  const { env, now, store = attendanceStore, record = recordChange } = options;
  const router = Router();
  router.use(express.json({ limit: "32kb" }));
  router.use((_req, res, next) => (attendanceEnabled(env) ? next() : fail(res, 404, "not_found")));

  // --- The manager's own days ---

  const ownManagerId = (res: Response): number | null => {
    const access = accessOf(res);
    return access.roles.has("manager") ? access.manager!.id : null;
  };

  router.get("/me", async (req, res) => {
    const managerId = ownManagerId(res);
    if (managerId === null) return fail(res, 403, "forbidden");
    const parsed = month.safeParse(req.query.month);
    if (!parsed.success) return fail(res, 400, "invalid");
    res.json({ today: localDate(now()), days: await store.loadDays([managerId], monthDates(parsed.data), now()) });
  });

  /** One day for the home screen. */
  router.get("/today", async (_req, res) => {
    const managerId = ownManagerId(res);
    if (managerId === null) return fail(res, 403, "forbidden");
    const [day] = await store.loadDays([managerId], [localDate(now())], now());
    res.json(day);
  });

  router.post("/check-in", async (req, res) => {
    const managerId = ownManagerId(res);
    if (managerId === null) return fail(res, 403, "forbidden");
    const parsed = checkInBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const result = await store.checkIn({ managerId, point: parsed.data, source: "app", at: now() });
    if (result.kind === "accepted") deliverArrivalsSoon();
    // The office's coordinates are nobody's business here.
    res.json(result.kind === "too_far"
      ? { kind: result.kind, office: result.office.name, distance: result.distance }
      : { kind: result.kind });
  });

  // --- Everybody, for administrators and ROPs ---

  const manage = Router();
  manage.use((_req: Request, res: Response, next: NextFunction) => (canManageAttendance(accessOf(res)) ? next() : fail(res, 403, "forbidden")));

  manage.get("/month", async (req, res) => {
    const parsed = month.safeParse(req.query.month);
    if (!parsed.success) return fail(res, 400, "invalid");
    const today = localDate(now());
    const people = await store.loadPeople(today);
    const [days, offices, settings] = await Promise.all([
      store.loadDays(people.map((person) => person.id), monthDates(parsed.data), now()),
      store.listOffices(),
      store.loadSettings(),
    ]);
    res.json({ today, people, days: days.filter((day) => day.status !== "unscheduled"), offices, settings });
  });

  /** Validates, writes, answers `{ ok: true }`. What `save` returns goes to the log of changes; null means nothing was found. */
  const write = <T>(schema: z.ZodType<T>, save: (data: T, setBy: string) => Promise<Change | null | void>) => async (req: Request, res: Response): Promise<void> => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const { telegramUserId } = accessOf(res);
    const change = await save(parsed.data, telegramUserId);
    if (change === null) return fail(res, 404, "not_found");
    if (change) await record({ telegramUserId, source: "app" }, change);
    // Who changed what stays in the log, without coordinates or names.
    console.log(`[Attendance] ${req.path} by ${telegramUserId}`);
    res.json({ ok: true });
  };

  const rulesText = ({ graceMinutes, liveOnly }: attendanceStore.AttendanceSettings): string => `${graceMinutes}${liveOnly ? "+live" : ""}`;

  manage.post("/schedule", write(scheduleBody, async (data, setBy) => {
    await store.saveSchedule({ ...data, setBy });
    const names = (await store.loadPeople(localDate(now()))).filter((person) => data.managerIds.includes(person.id)).map((person) => person.name);
    return { action: "schedule", target: names.length > 3 ? `${names.length} menejer` : names.join(", "), after: data.effectiveFrom };
  }));
  manage.post("/day", write(dayBody, (data, setBy) => store.markDay({ ...data, setBy })));
  manage.post("/offices", write(officeBody, async (data) => {
    await store.addOffice(data);
    return { action: "office_added", target: data.name };
  }));
  manage.post("/offices/update", write(officeEditBody, async (data) => (
    (await store.updateOffice(data)) ? { action: "office_changed", target: data.name } : null
  )));
  manage.post("/offices/remove", write(z.object({ id }), async (data) => {
    const office = (await store.listOffices()).find((item) => item.id === data.id);
    if (!office) return null;
    await store.removeOffice(data.id);
    return { action: "office_removed", target: office.name };
  }));
  manage.post("/settings", write(settingsBody, async (data) => {
    const before = rulesText(await store.loadSettings());
    await store.saveSettings(data);
    return { action: "attendance_rules", target: "Davomat", before, after: rulesText(data) };
  }));
  router.use(manage);

  return router;
}
