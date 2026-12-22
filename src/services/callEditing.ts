import { prisma } from "../config/database";
import { recordChange, type Actor } from "./adminChanges";
import { formatManagerDisplayName } from "./managerDisplayName";

/**
 * Corrections of an analysed call by the owner. Only our own record changes:
 * the note in amoCRM and the row in Google Sheets keep the first version.
 */

type CallsDatabase = Pick<
  typeof prisma,
  "call" | "callAnalysis" | "callTranscript" | "manager" | "deal" | "adminChange" | "telegramLink" | "$transaction"
>;

export interface CallChanges {
  managerId?: number;
  /** Null detaches the call from its deal. */
  dealId?: number | null;
  /** Scores by key, 1–10; keys that are not sent stay. */
  criteria?: Record<string, number>;
  summary?: string;
  strengths?: string[];
  weaknesses?: string[];
  /** Advice for the manager; the one for the client stays. */
  advice?: string[];
}

export interface CallEditingDependencies {
  db?: CallsDatabase;
  /** Copies the deal from amoCRM when we do not have it yet. */
  ensureDeal?: (dealId: number) => Promise<void>;
}

async function ensureDealFromAmo(dealId: number): Promise<void> {
  const { ensureDealInDb } = await import("./amocrm");
  await ensureDealInDb(dealId);
}

/** Tashkent, the same offset as in attendance and reports. */
const LOCAL_OFFSET_MS = 5 * 60 * 60 * 1000;

const asObject = (value: unknown): Record<string, unknown> => (
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
);

const labelOf = (call: { startedAt: Date; manager: { name: string } | null }): string => {
  const [date, time] = new Date(call.startedAt.getTime() + LOCAL_OFFSET_MS).toISOString().split("T");
  return `${call.manager ? formatManagerDisplayName(call.manager.name) : "—"}, ${date} ${time.slice(0, 5)}`;
};

/** `no_deal`: amoCRM knows no such deal either. Throws when amoCRM does not answer. */
export async function editCall(
  callId: number,
  changes: CallChanges,
  actor: Actor,
  { db = prisma, ensureDeal = ensureDealFromAmo }: CallEditingDependencies = {},
): Promise<"saved" | "missing" | "no_deal"> {
  const call = await db.call.findUnique({ where: { id: callId }, include: { analysis: true, manager: { select: { name: true } } } });
  if (!call?.analysis) return "missing";
  const { managerId, dealId, criteria, summary, strengths, weaknesses, advice } = changes;
  if (managerId !== undefined && !(await db.manager.findUnique({ where: { id: managerId }, select: { id: true } }))) return "missing";
  if (dealId) {
    await ensureDeal(dealId);
    if (!(await db.deal.findUnique({ where: { id: dealId }, select: { id: true } }))) return "no_deal";
  }

  const { analysis } = call;
  const scores = criteria && { ...asObject(analysis.criteria), ...criteria };
  // The total is the sum of the criteria, exactly as the analysis counts it.
  const overallScore = scores && Object.values(scores).reduce<number>((sum, score) => sum + (typeof score === "number" ? score : 0), 0);
  await db.$transaction([
    db.call.update({ where: { id: callId }, data: { managerId, dealId } }),
    db.callAnalysis.update({
      where: { callId },
      data: {
        criteria: scores as object | undefined, overallScore, summary, strengths, weaknesses,
        recommendations: advice && { ...asObject(analysis.recommendations), manager: advice },
      },
    }),
  ]);
  const before = analysis.overallScore === null ? null : String(Math.round(analysis.overallScore));
  const after = overallScore === undefined ? before : String(Math.round(overallScore));
  // Without a new score the line only says that something was corrected.
  await recordChange(actor, { action: "call_edited", target: labelOf(call), ...(before !== after && { before, after }) }, db);
  return "saved";
}

/**
 * Removes the review and the transcript. The bare call stays, marked, or the
 * next history import would take it for a new one and analyse it again.
 */
export async function deleteCall(callId: number, actor: Actor, db: CallsDatabase = prisma): Promise<boolean> {
  const call = await db.call.findUnique({ where: { id: callId }, include: { analysis: { select: { id: true } }, manager: { select: { name: true } } } });
  if (!call?.analysis) return false;
  await db.$transaction([
    db.callAnalysis.deleteMany({ where: { callId } }),
    db.callTranscript.deleteMany({ where: { callId } }),
    db.call.update({ where: { id: callId }, data: { processingStatus: "deleted" } }),
  ]);
  await recordChange(actor, { action: "call_deleted", target: labelOf(call) }, db);
  return true;
}
