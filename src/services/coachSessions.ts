import { prisma } from "../config/database";
import { MIN_DISCIPLINE_MESSAGE_WORDS } from "../config/disciplinePilot";
import { countWords, maybeRestorePilotManagerAccess } from "./disciplineCheck";
import { summarizeError } from "./errorSummary";

/**
 * A manager's question to the coach counts towards the daily norm once it is
 * long enough, wherever it was asked. Reaching the norm gives a pilot manager
 * their amoCRM access back; true when that happened now. Never throws: the
 * answer is already there.
 */
export async function countCoachQuestion(input: { managerId: number; question: string; answer: string; period: string }): Promise<boolean> {
  if (countWords(input.question) < MIN_DISCIPLINE_MESSAGE_WORDS) return false;
  try {
    await prisma.aiTrainerSession.create({ data: input });
  } catch (error) {
    console.error("[AiSession] Save failed:", summarizeError(error));
  }
  try {
    const restored = await maybeRestorePilotManagerAccess(input.managerId);
    if (restored) console.log(`[Discipline] Restored amoCRM access for manager ${input.managerId}`);
    return restored;
  } catch (error) {
    console.error("[Discipline] Restore failed:", summarizeError(error));
    return false;
  }
}
