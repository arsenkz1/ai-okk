import { useState, type ReactNode } from "react";
import { ApiError, apiGet, runAction } from "./api";
import { errorText } from "./errors";
import { formatDateTime, formatNumber } from "./format";
import { Confirm, ErrorCard, LoadingCard, Tile } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { closeApp } from "./telegram";
import { useApi } from "./useApi";
import { useSave } from "./useSave";

/** Mirrors src/miniapp/phoenixRoutes.ts. */
interface PhoenixState {
  on: boolean;
  changedBy: string | null;
  changedAt: string | null;
  limit: number | null;
  limitValue: number;
  maxLimit: number;
  startLiftsLimit: boolean;
  used: number;
  watching: number;
  dueNow: number;
  moved24h: number;
  failed24h: number;
  uncertain: number;
  block: string | null;
}

interface LeadCheck {
  leadId: number;
  kind: string;
  pipeline: string | null;
  idleDays: number | null;
  dueAt: string | null;
  url: string | null;
}

/** Why nothing moves. The first group is for whoever looks after the server. */
const BLOCKS: Record<string, (state: PhoenixState) => string> = {
  worker_off: () => "Serverda ko'chirish xizmati o'chiq, hech narsa ko'chmaydi. Texnik mas'ulga ayting.",
  mode_unset: () => "Serverda ish rejimi berilmagan, xizmat ishga tushmaydi. Texnik mas'ulga ayting.",
  not_activated: () => "Xizmat serverda hali ishga tushirilmagan. Texnik mas'ulga ayting.",
  no_baseline: () => "Serverda boshlang'ich ro'yxat tayyor emas, ko'chirish kutib turibdi. Texnik mas'ulga ayting.",
  no_watches: () => "Kuzatuvda bitta ham bitim yo'q: amoCRM xabarlari kelmayapti. Texnik mas'ulga ayting.",
  test_mode: () => "Sinov rejimi: bir nechta bitim ko'chadi, xolos.",
  test_spent: () => "Sinov rejimi tugadi, boshqa bitim ko'chmaydi.",
  paused: () => "Bitimlar ko'chmaydi va yangi tegishlar kuzatilmaydi.",
  uncertain: ({ uncertain }) => `${uncertain} ta bitim bo'yicha amoCRM aniq javob bermadi. Ular navbatdan chiqqan, amoCRMda qo'lda tekshiring.`,
  limit_spent: () => "Bugungi limit tugadi. Qolgani soat 14:00 dan keyin ko'chadi.",
  failing: ({ failed24h }) => `Oxirgi 24 soatda ${failed24h} ta urinish xato bilan tugadi, birortasi ham ko'chmadi.`,
};

export function Phoenix({ onBack }: { onBack: () => void }) {
  const { state, retry, reload } = useApi<PhoenixState>("/phoenix");
  return (
    <main className="screen">
      <ScreenHeader title="Feniks" note="3 kun tegilmagan bitimlar Feniksga ko'chadi" icon="phoenix" onBack={onBack} />
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {state.status === "ready" && <Controls data={state.data} onChanged={reload} />}
      <LeadCheckForm />
    </main>
  );
}

function Controls({ data, onChanged }: { data: PhoenixState; onChanged: () => Promise<void> }) {
  const block = data.block && BLOCKS[data.block]?.(data);
  return (
    <>
      <section className="card notice" aria-label="Holat">
        <div className="pair">
          <b>Ko'chirish</b>
          <span className={`badge ${data.on ? "tone-on_time" : "tone-absent"}`}>{data.on ? "Yoqilgan" : "To'xtatilgan"}</span>
        </div>
        {block && <p>{block}</p>}
        {data.changedBy && data.changedAt && <p className="muted small">Oxirgi o'zgarish: {data.changedBy}, {formatDateTime(data.changedAt)}</p>}
        <Switch data={data} onChanged={onChanged} />
      </section>
      <dl className="tiles">
        <Tile
          label="Bugun ko'chdi"
          value={<>{formatNumber(data.used)}{data.limit !== null && <small> / {data.limit}</small>}</>}
          note={data.limit === null ? "Limit yo'q" : "14:00 dan 14:00 gacha"}
        />
        <Tile label="Navbatda" value={formatNumber(data.dueNow)} note="3 kundan o'tgan" />
        <Tile label="Kuzatuvda" value={formatNumber(data.watching)} note="Muddati kelganda ko'chadi" />
        <Tile label="24 soatda" value={formatNumber(data.moved24h)} note={data.failed24h > 0 ? `${data.failed24h} ta xato` : "Xato yo'q"} />
      </dl>
      <Limit key={`${data.limit}`} data={data} onChanged={onChanged} />
    </>
  );
}

function Switch({ data, onChanged }: { data: PhoenixState; onChanged: () => Promise<void> }) {
  const { busy, error, setError, save } = useSave(onChanged);
  const [sent, setSent] = useState(false);

  async function propose(): Promise<void> {
    setError(null);
    try {
      await runAction({ id: "inactivity_on" });
      setSent(true);
      // The list and the question arrive in the chat behind the app.
      closeApp();
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  return (
    <>
      {!data.on && data.startLiftsLimit && <p className="muted small">Yoqilganda kunlik limit olib tashlanadi. Kerak bo'lsa, pastda sonini saqlang.</p>}
      {data.on ? (
        <>
          <button type="button" className="button button--quiet" onClick={() => void propose()}>Kutib qolganlarni hozir ko'chirish</button>
          <p className="muted small">Bot ro'yxatni chatga yuboradi va tasdiq so'raydi.</p>
          <Confirm
            label="Ko'chirishni to'xtatish"
            question={`Navbat tozalanadi: ${formatNumber(data.watching)} ta bitim kuzatuvdan chiqadi. Qayta yoqilganda 3 kun boshidan sanaladi.`}
            yes="Ha, to'xtatish"
            busy={busy}
            onYes={() => void save("/phoenix/switch", { on: false })}
          />
        </>
      ) : (
        <button type="button" className="button" disabled={busy} onClick={() => void save("/phoenix/switch", { on: true })}>{busy ? "Yoqilmoqda…" : "Yoqish"}</button>
      )}
      <div role="status">{sent && <p>So'rov botga yuborildi. Ro'yxatni chatda ko'ring.</p>}</div>
      {error && <p className="notice--error small" role="alert">{error}</p>}
    </>
  );
}

function Limit({ data, onChanged }: { data: PhoenixState; onChanged: () => Promise<void> }) {
  const [digits, setDigits] = useState(String(data.limitValue));
  const { busy, error, save } = useSave(onChanged);
  const limit = Number(digits);
  const valid = limit >= 1 && limit <= data.maxLimit;
  return (
    <section className="block">
      <h2>Kunlik limit</h2>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void save("/phoenix/limit", { limit });
        }}
      >
        <label className="field">
          <span>Bir kunda nechta bitim (1–{data.maxLimit})</span>
          <input type="text" inputMode="numeric" autoComplete="off" value={digits} aria-invalid={!valid} onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 3))} />
        </label>
        <p className="muted small">
          {data.limit === null ? "Hozir limit yo'q, muddati kelgan bitimlarning hammasi ko'chadi." : "Qolgan bitimlar keyingi kunni kutadi. Kun soat 14:00 da boshlanadi."}
        </p>
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={!valid || busy || limit === data.limit}>{data.limit === null ? "Limitni yoqish" : "Saqlash"}</button>
        {data.limit !== null && (
          <button type="button" className="button button--quiet" disabled={busy} onClick={() => void save("/phoenix/limit", { on: false })}>Limitni olib tashlash</button>
        )}
      </form>
    </section>
  );
}

// --- One deal ---

const NIGHTLY = "Har kuni 22:00 dagi tekshiruvda ko'chadi.";

const LEAD_ANSWERS: Record<string, { title: string; text: string }> = {
  lead_unavailable: { title: "Bitim o'qilmadi", text: "Bitim o'chirilgan, raqam noto'g'ri yoki amoCRM javob bermadi." },
  already_in_phoenix: { title: "Allaqachon Feniksda", text: "Hech narsa qilish shart emas." },
  outside_stages: { title: "Bu bosqichdan ko'chirilmaydi", text: "Faqat «Взято в работу» bosqichidagi bitimlar ko'chadi. Bu xato emas." },
  historical_never_baselined: { title: "Kuzatuvga tushmagan", text: `Bitim xizmat ishga tushishidan oldin ochilgan. ${NIGHTLY}` },
  never_seen: { title: "Kuzatuvga tushmagan", text: `amoCRMdan bu bitim bo'yicha xabar kelmagan. ${NIGHTLY}` },
  stopped_by_operator: { title: "Kuzatuvdan chiqarilgan", text: `Ko'chirish to'xtatilganda navbat tozalangan. Ko'chirish yoqilgan bo'lsa: ${NIGHTLY.toLowerCase()}` },
  uncertain: { title: "Qo'lda tekshiring", text: "amoCRM ko'chirishga aniq javob bermagan, shuning uchun qayta urinilmaydi. Keyingi tegishdan so'ng yana kuzatiladi." },
  outside_scope: { title: "Boshqa bosqichda edi", text: "Navbati kelganda bitim mos bosqichda turmagan. Keyingi tegishdan so'ng yana kuzatiladi." },
  moved_and_returned: { title: "Ko'chirilgan va qaytarilgan", text: "Keyingi tegishdan so'ng 3 kun qaytadan sanaladi." },
  not_due_yet: { title: "Muddati hali kelmagan", text: "Muddati kelganda o'zi ko'chadi." },
  due_waiting: { title: "Navbatda turibdi", text: "Muddati o'tgan. Odatda kunlik limit sabab kutadi, eng eskilari birinchi ko'chadi." },
  in_progress: { title: "Hozir ko'chirilmoqda", text: "Bir daqiqadan keyin qayta tekshiring." },
  skipped_other: { title: "Kuzatuv yopilgan", text: "Keyingi tegishdan so'ng yana kuzatiladi." },
};

function LeadCheckForm() {
  const [digits, setDigits] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LeadCheck | string | null>(null);

  async function check(): Promise<void> {
    setBusy(true);
    setResult(null);
    try {
      setResult(await apiGet<LeadCheck>(`/phoenix/lead/${digits}`));
    } catch (error) {
      setResult(error instanceof ApiError ? errorText(error) : errorText(null));
    } finally {
      setBusy(false);
    }
  }

  let answer: ReactNode = null;
  if (typeof result === "string") answer = <p className="notice--error small" role="alert">{result}</p>;
  else if (result) answer = <LeadAnswer check={result} />;

  return (
    <section className="block">
      <h2>Bitim nega ko'chmadi</h2>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void check();
        }}
      >
        <label className="field">
          <span>Bitim raqami (ID)</span>
          <input type="text" inputMode="numeric" autoComplete="off" value={digits} onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 12))} />
        </label>
        <button type="submit" className="button" disabled={busy || digits.length < 4}>{busy ? "Tekshirilmoqda…" : "Tekshirish"}</button>
        <div role="status">{answer}</div>
      </form>
    </section>
  );
}

function LeadAnswer({ check }: { check: LeadCheck }) {
  const { title, text } = LEAD_ANSWERS[check.kind] ?? LEAD_ANSWERS.skipped_other;
  return (
    <div className="confirm">
      <div>
        <b>{title}</b>
        <p>{text}</p>
      </div>
      {check.pipeline && (
        <dl className="pairs small">
          <div className="pair"><dt>Voronka</dt><dd>{check.pipeline}</dd></div>
          {check.idleDays !== null && <div className="pair"><dt>Oxirgi o'zgarish</dt><dd>{check.idleDays === 0 ? "bugun" : `${check.idleDays} kun oldin`}</dd></div>}
          {check.dueAt && <div className="pair"><dt>Muddati</dt><dd>{formatDateTime(check.dueAt)}</dd></div>}
        </dl>
      )}
      {check.url && <a className="textlink" href={check.url} target="_blank" rel="noreferrer">amoCRMda ochish</a>}
    </div>
  );
}
