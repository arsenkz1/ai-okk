import { useRef, useState } from "react";
import { todayDate } from "./attendance";
import { MonthSwitch } from "./Calendar";
import { formatMoney } from "./format";
import { Amount, Confirm, ErrorCard, LoadingCard, Select, useOwner } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";
import { useSave } from "./useSave";

/** Mirrors `AppPlan` in src/miniapp/plans.ts. */
interface Plan {
  managerId: number;
  name: string;
  teamId: number | null;
  team: string | null;
  target: number | null;
  achieved: number | null;
  previous: number | null;
}

export function Plans({ onBack }: { onBack: () => void }) {
  const [month, setMonth] = useState(() => todayDate().slice(0, 7));
  const [teamId, setTeamId] = useState<number | null>(null);
  const { state, retry, reload } = useApi<Plan[]>(`/plans?month=${month}`);

  // The filter keeps its names while another month loads.
  const last = useRef<Plan[]>([]);
  if (state.status === "ready") last.current = state.data;
  const teams = [...new Map(last.current.flatMap((plan) => (plan.teamId === null ? [] : [[plan.teamId, plan.team ?? ""] as const])))]
    .map(([id, name]) => ({ id, name }));

  const plans = state.status === "ready" ? state.data.filter((plan) => teamId === null || plan.teamId === teamId) : null;
  const sum = (field: "target" | "achieved"): number => (plans ?? []).reduce((total, plan) => total + (plan[field] ?? 0), 0);
  const target = sum("target");
  const missing = plans?.filter((plan) => plan.target === null).length ?? 0;

  return (
    <main className="screen">
      <ScreenHeader title="Rejalar" note="Menejerni bosing va rejani kiriting" icon="plans" onBack={onBack} />
      <div className="card months"><MonthSwitch month={month} onChange={setMonth} /></div>
      {teams.length > 1 && <Select label="Jamoa" all="Barchasi" options={teams} value={teamId} onChange={setTeamId} />}
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {plans && (
        <>
          <dl className="card pairs totals">
            <div className="pair"><dt>Jami reja</dt><dd>{formatMoney(target)} so'm</dd></div>
            <div className="pair"><dt>Bajarildi</dt><dd>{formatMoney(sum("achieved"))} so'm{target > 0 && ` (${percent(sum("achieved"), target)}%)`}</dd></div>
            {missing > 0 && <div className="pair"><dt>Rejasi yo'q</dt><dd>{missing} kishi</dd></div>}
          </dl>
          {plans.length === 0 ? <p className="card notice">Hali menejerlar yo'q.</p> : (
            <ul className="card list">
              {plans.map((plan) => <PlanRow key={`${month}:${plan.managerId}`} plan={plan} month={month} onSaved={reload} />)}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

const percent = (achieved: number, target: number): number => Math.round((achieved / target) * 100);

function PlanRow({ plan, month, onSaved }: { plan: Plan; month: string; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="row__text">
          <span className="row__label">{plan.name}</span>
          {plan.target !== null && <span className="row__hint">{formatMoney(plan.achieved ?? 0)} / {formatMoney(plan.target)} so'm</span>}
          {plan.target === null && <span className="tag">Reja belgilanmagan</span>}
        </span>
        {plan.target !== null && <b className="rank__value">{percent(plan.achieved ?? 0, plan.target)}%</b>}
      </button>
      {open && <PlanEditor plan={plan} month={month} onSaved={onSaved} onClose={() => setOpen(false)} />}
    </li>
  );
}

interface PlanEditorProps {
  plan: Plan;
  month: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

function PlanEditor({ plan, month, onSaved, onClose }: PlanEditorProps) {
  const [digits, setDigits] = useState(plan.target === null ? "" : String(plan.target));
  const isOwner = useOwner();
  const { busy, error, save } = useSave(onSaved);
  const amountTarget = Number(digits);

  /** Null removes the plan. */
  async function submit(amount: number | null): Promise<void> {
    if (await save("/plans", { managerId: plan.managerId, month, amountTarget: amount })) onClose();
  }

  return (
    <form
      className="editor"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(amountTarget);
      }}
    >
      <Amount label="Oylik reja, so'm" value={digits} onChange={setDigits} maxLength={11} />
      {plan.previous !== null && plan.previous !== amountTarget && (
        <button type="button" className="button button--quiet" onClick={() => setDigits(String(plan.previous))}>
          O'tgan oydagidek: {formatMoney(plan.previous)}
        </button>
      )}
      {error && <p className="notice--error small" role="alert">{error}</p>}
      <button type="submit" className="button" disabled={busy || amountTarget === 0 || amountTarget === plan.target}>
        {busy ? "Saqlanmoqda…" : "Saqlash"}
      </button>
      {isOwner && plan.target !== null && (
        <Confirm label="Rejani o'chirish" question="Menejer bu oy rejasiz qoladi. Bajarilgan sotuvlar o'zgarmaydi." yes="Ha, o'chirish" busy={busy} onYes={() => void submit(null)} />
      )}
    </form>
  );
}
