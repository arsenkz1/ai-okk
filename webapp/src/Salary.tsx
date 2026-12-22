import { useState } from "react";
import { calculateSalary } from "../../src/services/salaryCalculator";
import { formatNumber } from "./format";
import { ErrorCard, LoadingCard } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

/** The figures come from the same function the bot's calculator uses. */
export function Salary({ onBack }: { onBack: () => void }) {
  const { state, retry } = useApi<{ rate: number | null }>("/salary");
  return (
    <main className="screen">
      <ScreenHeader title="Maosh kalkulyatori" note="Dastlabki hisob, bonus va jarimalarsiz" icon="salary" onBack={onBack} />
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {state.status === "ready" && <Calculator storedRate={state.data.rate} />}
    </main>
  );
}

const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`;
const toNumber = (digits: string): number | null => (digits === "" ? null : Number(digits));

function Calculator({ storedRate }: { storedRate: number | null }) {
  const [typedRate, setTypedRate] = useState("");
  const [days, setDays] = useState("");
  const [plan, setPlan] = useState("");
  const [fact, setFact] = useState("");

  const input = {
    fixedMonthlyRate: storedRate ?? toNumber(typedRate),
    workedDays: toNumber(days),
    plan: toNumber(plan),
    fact: toNumber(fact),
  };
  const tooManyDays = input.workedDays !== null && input.workedDays > 31;
  const { fixedMonthlyRate, workedDays } = input;
  const result = fixedMonthlyRate && workedDays && !tooManyDays && input.plan && input.fact !== null
    ? calculateSalary({ fixedMonthlyRate, workedDays, plan: input.plan, fact: input.fact })
    : null;

  return (
    <>
      <form className="card form" onSubmit={(event) => event.preventDefault()}>
        {storedRate === null
          ? <Amount label="Oylik stavka, so'm" value={typedRate} onChange={setTypedRate} />
          : <p className="pair"><span>Oylik stavka</span><b>{formatNumber(storedRate)}</b></p>}
        <Amount label="Ishlangan kunlar" value={days} onChange={setDays} maxLength={2} error={tooManyDays ? "31 kundan oshmasin" : undefined} />
        <Amount label="Davr uchun reja, so'm" value={plan} onChange={setPlan} />
        <Amount label="Sotuv fakti, so'm" value={fact} onChange={setFact} />
      </form>
      <section className="mast" aria-live="polite">
        {result ? (
          <>
            <div>
              <p className="mast__note">Jami, so'm</p>
              <p className="mast__hero"><b>{formatNumber(result.total)}</b></p>
            </div>
            <dl className="pairs">
              <div className="pair"><dt>Reja bajarildi</dt><dd>{percent(result.planRatio)}</dd></div>
              <div className="pair"><dt>Smena narxi ({percent(result.shiftCoefficient)})</dt><dd>{formatNumber(result.shiftCost)}</dd></div>
              <div className="pair"><dt>Oklad</dt><dd>{formatNumber(result.baseSalary)}</dd></div>
              <div className="pair"><dt>Bonus ({percent(result.bonusRate)})</dt><dd>{formatNumber(result.bonus)}</dd></div>
            </dl>
          </>
        ) : (
          <p className="mast__note">Barcha maydonlarni to'ldiring, natija shu yerda chiqadi. Sotuv bo'lmasa, 0 yozing.</p>
        )}
      </section>
    </>
  );
}

interface AmountProps {
  label: string;
  value: string;
  onChange: (digits: string) => void;
  maxLength?: number;
  error?: string;
}

function Amount({ label, value, onChange, maxLength = 12, error }: AmountProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={error !== undefined}
        value={value === "" ? "" : formatNumber(Number(value))}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, maxLength))}
      />
      {error && <em className="field__error">{error}</em>}
    </label>
  );
}
