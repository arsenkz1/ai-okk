import express, { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../config/database";
import { hasRole, type Access } from "../bot/access";
import { buildAiSystemPrompt } from "../bot/actions/aiCoach";
import { createStateMap } from "../bot/stateStore";
import { buildSupervisorAiPrompt } from "../bot/supervisorAi";
import type { GeminiMessage } from "../services/aiAnalysis";
import { summarizeError } from "../services/errorSummary";
import { formatManagerDisplayName } from "../services/managerDisplayName";
import { fail } from "./errors";
import { periodRange, PERIODS, resolveScope, type Period } from "./summary";

/**
 * `/api/app/coach/*`: the AI coach. Everybody asks about their own calls;
 * those who lead also about the people whose numbers they see.
 *
 * The conversation is the app's own, apart from the bot's: an open one there
 * would make the bot read every message, a deal number included, as a question.
 */

export interface CoachPeople {
  /** False for an administrator who is not a salesperson. */
  own: boolean;
  people: Array<{ id: number; name: string }>;
}

export interface CoachMessage {
  from: "me" | "ai";
  text: string;
}

interface Subject {
  managerId: number;
  name: string;
  own: boolean;
}

/** One per user and person asked about; a day after the last answer it is gone. */
const CHAT_TTL_SECONDS = 24 * 60 * 60;
const MAX_MESSAGES = 40;
export const MAX_QUESTION_LENGTH = 1_000;

export async function loadCoachPeople(access: Access): Promise<CoachPeople> {
  const own = access.roles.has("manager");
  if (!hasRole(access, "admin", "rop", "teamlead")) return { own, people: [] };
  const { managerIds } = await resolveScope(access);
  const rows = await prisma.manager.findMany({
    where: { id: { in: managerIds } }, orderBy: { name: "asc" }, select: { id: true, name: true },
  });
  return {
    own,
    people: rows
      .filter(({ id }) => id !== access.manager?.id)
      .map(({ id, name }) => ({ id, name: formatManagerDisplayName(name) })),
  };
}

const services = {
  loadCoachPeople,
  chats: createStateMap<GeminiMessage[]>("app:coach:", CHAT_TTL_SECONDS),
  buildPrompt(access: Access, subject: Subject, period: Period, now: Date): Promise<string> {
    const { from } = periodRange(period, now);
    return subject.own
      ? buildAiSystemPrompt(subject.managerId, subject.name, period, from)
      : buildSupervisorAiPrompt(subject.managerId, subject.name, hasRole(access, "admin", "rop") ? "ROP" : "TEAMLEAD", { from, period });
  },
  // Both imported on first use: the Gemini client and amoCRM rights need the environment.
  async chat(history: GeminiMessage[], prompt: string): Promise<string> {
    const { chatWithGemini } = await import("../services/aiAnalysis");
    return chatWithGemini(history, prompt);
  },
  async countQuestion(input: { managerId: number; question: string; answer: string; period: string }): Promise<boolean> {
    const { countCoachQuestion } = await import("../services/coachSessions");
    return countCoachQuestion(input);
  },
};
export type CoachStore = typeof services;

/** Null: about oneself. */
const managerId = z.number().int().positive().nullable();
const askBody = z.object({
  managerId,
  period: z.enum(PERIODS),
  question: z.string().trim().min(2).max(MAX_QUESTION_LENGTH),
});
const clearBody = z.object({ managerId });

const accessOf = (res: Response): Access => res.locals.miniApp.access as Access;

export function createCoachRoutes(options: { now: () => Date; store?: CoachStore }): Router {
  const { now, store = services } = options;
  const router = Router();
  router.use(express.json({ limit: "16kb" }));

  /** Null for a person the user has no business asking about. */
  async function subjectOf(access: Access, id: number | null): Promise<Subject | null> {
    if (id === null || id === access.manager?.id) {
      return access.roles.has("manager") ? { managerId: access.manager!.id, name: formatManagerDisplayName(access.manager!.name), own: true } : null;
    }
    const person = (await store.loadCoachPeople(access)).people.find((item) => item.id === id);
    return person ? { managerId: person.id, name: person.name, own: false } : null;
  }
  const chatKey = (access: Access, subject: Subject): string => `${access.telegramUserId}:${subject.managerId}`;

  router.get("/", async (_req, res) => {
    res.json(await store.loadCoachPeople(accessOf(res)));
  });

  router.get("/chat", async (req, res) => {
    const raw = String(req.query.managerId ?? "");
    if (!/^\d{0,9}$/.test(raw)) return fail(res, 400, "invalid");
    const subject = await subjectOf(accessOf(res), raw === "" ? null : Number(raw));
    if (!subject) return fail(res, 404, "not_found");
    res.json(((await store.chats.get(chatKey(accessOf(res), subject))) ?? []).map(toMessage));
  });

  // Keys being answered: a second question would overwrite the first one's answer.
  const answering = new Set<string>();

  router.post("/ask", async (req, res) => {
    const parsed = askBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const { period, question } = parsed.data;
    const access = accessOf(res);
    const subject = await subjectOf(access, parsed.data.managerId);
    if (!subject) return fail(res, 404, "not_found");
    const key = chatKey(access, subject);
    if (answering.has(key)) return fail(res, 409, "busy");
    answering.add(key);
    try {
      const history: GeminiMessage[] = [...((await store.chats.get(key)) ?? []), { role: "user", parts: [{ text: question }] }];
      // Built for every question, so the coach knows the calls of the last hour.
      const prompt = await store.buildPrompt(access, subject, period, now());
      let answer: string;
      try {
        answer = await store.chat(history, prompt);
      } catch (error) {
        console.error("[MiniApp] coach did not answer:", summarizeError(error));
        return fail(res, 503, "ai_unavailable");
      }
      await store.chats.set(key, [...history, { role: "model" as const, parts: [{ text: answer }] }].slice(-MAX_MESSAGES));
      const restored = subject.own && await store.countQuestion({ managerId: subject.managerId, question, answer, period });
      res.json({ restored });
    } finally {
      answering.delete(key);
    }
  });

  router.post("/clear", async (req, res) => {
    const parsed = clearBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, "invalid");
    const subject = await subjectOf(accessOf(res), parsed.data.managerId);
    if (!subject) return fail(res, 404, "not_found");
    await store.chats.delete(chatKey(accessOf(res), subject));
    res.json({ ok: true });
  });

  return router;
}

const toMessage = ({ role, parts }: GeminiMessage): CoachMessage => ({ from: role === "user" ? "me" : "ai", text: parts.map((part) => part.text).join("") });
