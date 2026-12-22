import { useState } from "react";
import { todayDate } from "./attendance";
import { formatNumber, monthName } from "./format";
import { Amount, Chips, ErrorCard, LoadingCard } from "./parts";
import { payFor, usePayWeeks, weekDays, weekLabel, type OwnPay, type PayInput, type PayMonth, type PayWeek } from "./pay";
import { ScreenHeader } from "./ScreenHeader";

/** The figures come from the same function the bot's calculator uses. */
export function Salary({ onBack }: { onBack: () => void }) {
  const [month, setMonth] = useState<PayMonth>("current");
  // Kept here: a rate typed for one week holds for the others.
  const [typedRate, setTypedRate] = useState("");
  const { state, retry } = usePayWeeks(month);
  const current = Number(todayDate().slice(5, 7));
  const previous = current === 1 ? 12 : current - 1;
  const months = [{ id: "previous", label: monthName(previous) }, { id: "current", label: monthName(current) }] as const;
  // Whoever has no weeks of their own has nothing to switch.
  const simulator = state.status === "ready" && month === "current" && state.data.weeks.length === 0;

  return (
    <main className="screen">
      <ScreenHeader title="Maosh kalkulyatori" note={simulator ? "Bir haftalik hisob, bonus va jarimalarsiz" : "Haftalik hisob, qo'shimcha bonus va jarimalarsiz"} icon="salary" onBack={onBack} />
      {(month === "previous" || (state.status === "ready" && !simulator)) && <Chips label="Oy" options={months} value={month} onChange={setMonth} />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {state.status === "loading" && <LoadingCard />}
      {simulator && <Calculator week={null} typedRate={typedRate} onRate={setTypedRate} />}
      {state.status === "ready" && !simulator && (
        <Weeks key={month} pay={state.data} typedRate={typedRate} onRate={setTypedRate} />
      )}
    </main>
  );
}

const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`;
const toText = (value: number | null): string => (value === null ? "" : String(value));
const toNumber = (digits: string): number | null => (digits === "" ? null : Number(digits));

interface WeeksProps {
  pay: OwnPay;
  typedRate: string;
  onRate: (value: string) => void;
}

function Weeks({ pay, typedRate, onRate }: WeeksProps) {
  const [from, setFrom] = useState(pay.weeks[pay.weeks.length - 1].from);
  const week = pay.weeks.find((item) => item.from === from)!;
  const totals = pay.weeks.map((item) => ({ item, total: payFor({ ...item, rate: item.rate ?? toNumber(typedRate) })?.total ?? null }));
  const counted = totals.filter(({ total }) => total !== null);

  return (
    <>
      <Chips label="Hafta" options={pay.weeks.map((item) => ({ id: item.from, label: weekDays(item) }))} value={from} onChange={setFrom} />
      {pay.salesMissing && <p className="card notice">amoCRM javob bermadi. Sotuvni o'zingiz yozing yoki keyinroq qayta oching.</p>}
      <Calculator key={from} week={week} typedRate={typedRate} onRate={onRate} />
      {counted.length > 0 && (
        <section className="block" aria-labelledby="weeks">
          <h2 id="weeks">Haftalar bo'yicha, so'm</h2>
          <dl className="card form pairs">
            {totals.map(({ item, total }) => (
              <div key={item.from} className="pair"><dt>{weekLabel(item)}</dt><dd>{total === null ? "—" : formatNumber(total)}</dd></div>
            ))}
            <div className="pair">
              <dt>{counted.length === totals.length ? "Jami" : `Jami, ${counted.length} hafta`}</dt>
              <dd><b>{formatNumber(counted.reduce((sum, { total }) => sum + total!, 0))}</b></dd>
            </div>
          </dl>
        </section>
      )}
    </>
  );
}

/** Starts from the week's own figures; all but the stored rate can be tried differently. */
function Calculator({ week, typedRate, onRate }: { week: PayWeek | null; typedRate: string; onRate: (value: string) => void }) {
  const known: PayInput = week ?? { rate: null, days: null, plan: null, fact: null };
  const [days, setDays] = useState(toText(known.days));
  const [plan, setPlan] = useState(toText(known.plan));
  const [fact, setFact] = useState(toText(known.fact));

  const input: PayInput = { rate: known.rate ?? toNumber(typedRate), days: toNumber(days), plan: toNumber(plan), fact: toNumber(fact) };
  const tooManyDays = input.days !== null && input.days > 31;
  const result = tooManyDays ? null : payFor(input);
  const changed = input.days !== known.days || input.plan !== known.plan || input.fact !== known.fact;
  const restore = (): void => {
    setDays(toText(known.days));
    setPlan(toText(known.plan));
    setFact(toText(known.fact));
  };

  const answer = (
    <section className="mast" aria-live="polite">
      {result ? (
        <>
          <div>
            <p className="mast__note">{week ? `${weekLabel(week)}, so'm` : "Jami, so'm"}</p>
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
  );

  return (
    <>
      {/* Known figures: the pay is what one came for. Nothing known: first the fields. */}
      {week && answer}
      <form className="card form" onSubmit={(event) => event.preventDefault()}>
        {known.rate === null
          ? <Amount label="Oylik stavka, so'm" value={typedRate} onChange={onRate} />
          : <p className="pair"><span>Oylik stavka</span><b>{formatNumber(known.rate)}</b></p>}
        <Amount label="Ishlangan kunlar" value={days} onChange={setDays} maxLength={2} error={tooManyDays ? "31 kundan oshmasin" : undefined} />
        <Amount label="Hafta uchun reja, so'm" value={plan} onChange={setPlan} />
        <Amount label="Sotuv fakti, so'm" value={fact} onChange={setFact} />
        {week && (changed
          ? <button type="button" className="link" onClick={restore}>Haqiqiy raqamlarimni qaytarish</button>
          : (
            <p className="muted small">
              {known.plan !== null && "Hafta rejasi oylik rejangizdan ish kunlariga qarab olingan. "}
              Raqamlarni o'zgartirib, boshqa natijani ham sinab ko'ring.
            </p>
          ))}
      </form>
      {!week && answer}
    </>
  );
}
