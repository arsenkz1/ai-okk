import { prisma } from "../config/database";
import { summarizeError } from "./errorSummary";
import { sendArrival, StaffSheetError, staffSheetConfig, type StaffSheetConfig } from "./staffSheet";

/**
 * Sends arrivals to the attendance spreadsheet. The arrival is saved first and
 * marked `pending`, so nothing is lost while Google is slow or down, or the
 * person is not matched with the spreadsheet yet.
 */

type Database = Pick<typeof prisma, "attendanceCheckIn">;

/** The spreadsheet refuses anything older than a day. */
const MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_PAUSE_MINUTES = 60;
const AT_ONCE = 3;

export const NOT_LINKED = "NOT_LINKED";

const recent = (now: Date): { gte: Date } => ({ gte: new Date(now.getTime() - MAX_AGE_MS) });

/** 2, 4, 8 ... 60 minutes: a wrong phone is worth another try only once somebody has fixed it. */
const isDue = (row: { sheetAttempts: number; sheetTriedAt: Date | null }, now: Date): boolean => (
  !row.sheetTriedAt || now.getTime() - row.sheetTriedAt.getTime() >= Math.min(2 ** row.sheetAttempts, MAX_PAUSE_MINUTES) * 60_000
);

const findPending = (now: Date, db: Database) => db.attendanceCheckIn.findMany({
  where: { sheetStatus: "pending", arrivedAt: recent(now) },
  orderBy: { arrivedAt: "asc" },
  select: {
    id: true, managerId: true, arrivedAt: true, sheetAttempts: true, sheetTriedAt: true,
    manager: { select: { staffMember: { select: { phone: true } } } },
  },
});

/** Returns how many the spreadsheet has now. */
export async function deliverArrivals(
  options: { now?: Date; config?: StaffSheetConfig | null; db?: Database; send?: typeof sendArrival; retryNow?: boolean } = {},
): Promise<number> {
  const { now = new Date(), config = staffSheetConfig(), db = prisma, send = sendArrival, retryNow = false } = options;
  if (!config) return 0;
  const queue = (await findPending(now, db)).filter((row) => row.manager.staffMember?.phone && (retryNow || isDue(row, now)));
  let delivered = 0;
  let locked = false;

  const deliver = async (row: (typeof queue)[number]): Promise<void> => {
    // The timer and a fresh arrival may pick the same row: one of them gets it.
    const { count } = await db.attendanceCheckIn.updateMany({
      where: { id: row.id, sheetStatus: "pending", sheetAttempts: row.sheetAttempts },
      data: { sheetAttempts: row.sheetAttempts + 1, sheetTriedAt: now },
    });
    if (count === 0) return;
    let status = "sent";
    let failure: string | null = null;
    try {
      await send(config, { phone: row.manager.staffMember!.phone!, at: row.arrivedAt });
    } catch (error) {
      const code = error instanceof StaffSheetError ? error.code : "UNAVAILABLE";
      // An earlier try got through although its answer did not, or they marked themselves there.
      if (code !== "ALREADY_MARKED") {
        status = code === "TOO_OLD" ? "failed" : "pending";
        failure = code;
        locked ||= code === "UNAUTHORIZED";
        console.warn(`[StaffSheet] arrival of manager ${row.managerId} was not accepted: ${code}`, error instanceof StaffSheetError ? "" : summarizeError(error));
      }
    }
    await db.attendanceCheckIn.updateMany({ where: { id: row.id }, data: { sheetStatus: status, sheetError: failure } });
    if (status === "sent") delivered += 1;
  };

  // With a wrong key the rest would fail the same way.
  for (let index = 0; index < queue.length && !locked; index += AT_ONCE) {
    await Promise.all(queue.slice(index, index + AT_ONCE).map(deliver));
  }
  if (delivered > 0) console.log(`[StaffSheet] arrivals sent: ${delivered}`);
  return delivered;
}

/** After an arrival: the person does not wait for Google. */
export function deliverArrivalsSoon(retryNow = false): void {
  void deliverArrivals({ retryNow }).catch((error) => console.error("[StaffSheet] arrivals were not sent:", summarizeError(error)));
}

export interface DeliveryState {
  sent: number;
  /** `reason` is null while the first try is still ahead. */
  waiting: Array<{ managerId: number; arrivedAt: string; reason: string | null }>;
}

/** The last 24 hours; what is older can no longer be sent. */
export async function loadDeliveries(now: Date, db: Database = prisma): Promise<DeliveryState> {
  const rows = await db.attendanceCheckIn.findMany({
    where: { sheetStatus: { not: null }, arrivedAt: recent(now) },
    orderBy: { arrivedAt: "asc" },
    select: { managerId: true, arrivedAt: true, sheetStatus: true, sheetError: true, manager: { select: { staffMember: { select: { phone: true } } } } },
  });
  return {
    sent: rows.filter((row) => row.sheetStatus === "sent").length,
    waiting: rows.filter((row) => row.sheetStatus !== "sent").map((row) => ({
      managerId: row.managerId, arrivedAt: row.arrivedAt.toISOString(), reason: row.manager.staffMember?.phone ? row.sheetError : NOT_LINKED,
    })),
  };
}
