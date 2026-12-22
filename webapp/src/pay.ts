import { calculateSalary, type SalaryResult } from "../../src/services/salaryCalculator";
import { formatDay } from "./format";
import { useApi, type Loadable } from "./useApi";

export type PayMonth = "current" | "previous";

/** What one pay week is computed from; null is unknown, not zero. */
export interface PayInput {
  rate: number | null;
  days: number | null;
  plan: number | null;
  fact: number | null;
}

export interface PayWeek extends PayInput {
  from: string;
  to: string;
}

/** Mirrors `AppPayWeek` in src/miniapp/pay.ts. */
interface Answer {
  rate: number | null;
  weeks: Array<{ from: string; to: string; plan: number | null; days: number | null }>;
}

export interface OwnPay {
  rate: number | null;
  /** Oldest first, up to the one that is running; empty for an administrator. */
  weeks: PayWeek[];
  /** amoCRM did not answer: the sales can only be typed in. */
  salesMissing: boolean;
}

export function usePayWeeks(month: PayMonth): { state: Loadable<OwnPay>; retry: () => void } {
  const own = useApi<Answer>(`/salary?month=${month}`);
  const sales = useApi<number[] | null>(`/salary/sales?month=${month}`).state;
  const { retry } = own;
  if (own.state.status === "error") return { state: own.state, retry };
  if (own.state.status === "loading" || sales.status === "loading") return { state: { status: "loading" }, retry };
  const { rate, weeks } = own.state.data;
  const facts = sales.status === "ready" ? sales.data : null;
  return {
    state: {
      status: "ready",
      data: { rate, weeks: weeks.map((week, index) => ({ ...week, rate, fact: facts?.[index] ?? null })), salesMissing: sales.status === "error" },
    },
    retry,
  };
}

export function payFor({ rate, days, plan, fact }: PayInput): SalaryResult | null {
  return rate && days && plan && fact !== null
    ? calculateSalary({ fixedMonthlyRate: rate, workedDays: days, plan, fact })
    : null;
}

export const weekDays = ({ from, to }: Pick<PayWeek, "from" | "to">): string => `${Number(from.slice(8))}–${Number(to.slice(8))}`;

/** "22–31 dekabr" */
export const weekLabel = (week: Pick<PayWeek, "from" | "to">): string => `${Number(week.from.slice(8))}–${formatDay(week.to)}`;
