import { prisma } from "../config/database";
import { formatManagerDisplayName } from "./managerDisplayName";
import { staffSheetConfig } from "./staffSheet";

/**
 * Signing in with one's own phone number instead of a code. Numbers come from
 * the attendance spreadsheet, the only place that has them (staffDirectory.ts),
 * so whoever edits numbers there decides whose Telegram gets in.
 */

type Database = Pick<typeof prisma, "staffMember" | "telegramLink" | "$transaction">;

export const phoneLoginEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => staffSheetConfig(env) !== null;

/** The last nine digits, as the spreadsheet itself compares them. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : null;
}

export type PhoneLogin =
  | { kind: "linked"; name: string }
  /** Nobody with this number, or two people. */
  | { kind: "unknown" | "ambiguous" }
  /** In the spreadsheet, but not matched with a manager of ours. */
  | { kind: "unmatched" }
  | { kind: "inactive" }
  /** Already open in another Telegram account: only an administrator moves it. */
  | { kind: "taken" }
  /** This Telegram account belongs to another manager. */
  | { kind: "other_person" };

const newCode = async (): Promise<string> => (await import("./managerSync")).generateUniqueCode();

/** `phone` must be the one Telegram vouches for: the sender's own contact. */
export async function loginByPhone(
  input: { telegramUserId: string; phone: string },
  options: { db?: Database; generateCode?: () => Promise<string>; now?: Date } = {},
): Promise<PhoneLogin> {
  const { db = prisma, generateCode = newCode, now = new Date() } = options;
  const { telegramUserId } = input;
  const key = phoneKey(input.phone);
  if (!key) return { kind: "unknown" };
  const people = (await db.staffMember.findMany({
    where: { active: true, phone: { not: null } },
    select: { phone: true, manager: { select: { id: true, name: true, isActive: true } } },
  })).filter((person) => phoneKey(person.phone) === key);
  if (people.length !== 1) return { kind: people.length === 0 ? "unknown" : "ambiguous" };
  const { manager } = people[0];
  if (!manager) return { kind: "unmatched" };
  if (!manager.isActive) return { kind: "inactive" };

  const links = await db.telegramLink.findMany({
    where: { OR: [{ telegramUserId, status: "used" }, { managerId: manager.id, status: { in: ["issued", "used"] } }] },
    select: { id: true, managerId: true, telegramUserId: true, status: true },
  });
  const linked: PhoneLogin = { kind: "linked", name: formatManagerDisplayName(manager.name) };
  const own = links.find((link) => link.status === "used" && link.telegramUserId === telegramUserId);
  if (own) return own.managerId === manager.id ? linked : { kind: "other_person" };
  if (links.some((link) => link.status === "used")) return { kind: "taken" };

  // The waiting code is used up with it, so nobody else can enter by that code.
  const issued = links.find((link) => link.status === "issued");
  const used = { telegramUserId, status: "used", usedAt: now };
  await db.$transaction([
    // An expired link may still hold this account, and the column is unique.
    db.telegramLink.updateMany({ where: { telegramUserId }, data: { telegramUserId: null } }),
    issued
      ? db.telegramLink.update({ where: { id: issued.id }, data: used })
      : db.telegramLink.create({ data: { ...used, managerId: manager.id, oneTimeCode: await generateCode() } }),
  ]);
  return linked;
}
