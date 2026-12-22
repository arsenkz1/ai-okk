import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { apiPost, type Period } from "./api";
import { errorText } from "./errors";
import { Chips, ErrorCard, LoadingCard, PERIODS, Select } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

/** Mirrors src/miniapp/coachRoutes.ts. */
interface CoachPeople {
  own: boolean;
  people: Array<{ id: number; name: string }>;
}

interface Message {
  from: "me" | "ai";
  text: string;
}

const MAX_QUESTION = 1_000;
/** Gemini may be asked again several times before it answers. */
const ANSWER_TIMEOUT_MS = 95_000;

/** Kept under five words: a ready question must not count towards the daily norm. */
const OWN_STARTERS = ["Eng zaif tomonim nima?", "Bugun nimani mashq qilay?", "«Qimmat» desa, nima deyman?"];
const LEAD_STARTERS = ["Birinchi navbatda nimani yaxshilash kerak?", "Kuchli va zaif tomonlari qanday?", "Suhbatda nimalarni muhokama qilay?"];

export function Coach({ start = null, onBack }: { /** The person to ask about. */ start?: number | null; onBack: () => void }) {
  const [chosen, setChosen] = useState<number | null>(start);
  const [period, setPeriod] = useState<Period>("week");
  const { state, retry } = useApi<CoachPeople>("/coach");
  const data = state.status === "ready" ? state.data : null;
  // An administrator has no calls of their own.
  const subject = chosen ?? (data?.own ? "own" : null);
  const name = data?.people.find((person) => person.id === chosen)?.name;

  return (
    <main className="screen screen--chat">
      <ScreenHeader title="AI-murabbiy" note={name ? "Javoblar uning qo'ng'iroqlari asosida" : "Javoblar qo'ng'iroqlar asosida"} icon="ai" onBack={onBack} />
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {data && (
        <>
          <div className="filters">
            {data.people.length > 0 && <Select label="Kim haqida" all={data.own ? "O'zim haqimda" : "Menejerni tanlang"} options={data.people} value={chosen} onChange={setChosen} />}
            <Chips label="Qaysi qo'ng'iroqlar" options={PERIODS} value={period} onChange={setPeriod} />
          </div>
          {subject === null
            ? <p className="card notice">{data.people.length > 0 ? "Savol berish uchun menejerni tanlang." : "Hali menejerlar yo'q."}</p>
            : <Chat key={subject} managerId={subject === "own" ? null : subject} period={period} />}
        </>
      )}
    </main>
  );
}

function Chat({ managerId, period }: { managerId: number | null; period: Period }) {
  const { state, retry, reload } = useApi<Message[]>(`/coach/chat?managerId=${managerId ?? ""}`);
  const [draft, setDraft] = useState("");
  /** Asked, not answered yet. */
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [asking, setAsking] = useState(false);
  const lastQuestion = useRef<HTMLDivElement>(null);
  const messages = state.status === "ready" ? state.data : [];
  const lines = messages.length + (asked === null ? 0 : 1);
  const lastAsked = asked === null ? messages.map((message) => message.from).lastIndexOf("me") : -1;

  useEffect(() => {
    // A long answer is read from its beginning, right under the question.
    if (lines > 0) lastQuestion.current?.scrollIntoView({ block: "start" });
  }, [lines]);

  async function ask(text: string): Promise<void> {
    const question = text.trim();
    if (question.length < 2 || asked !== null) return;
    setAsked(question);
    setDraft("");
    setError(null);
    try {
      const answer = await apiPost<{ restored: boolean }>("/coach/ask", { managerId, period, question }, ANSWER_TIMEOUT_MS);
      if (answer.restored) setRestored(true);
    } catch (failure) {
      setError(errorText(failure));
      setDraft(question);
    }
    // Also after a failure: an answer may have been written after the connection broke.
    await reload().catch(() => undefined);
    setAsked(null);
  }

  async function clear(): Promise<void> {
    setAsking(false);
    setError(null);
    try {
      await apiPost("/coach/clear", { managerId });
      await reload();
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // A phone's Enter is a new line; a keyboard's sends, as in Telegram.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !window.matchMedia("(pointer: fine)").matches) return;
    event.preventDefault();
    void ask(draft);
  };

  if (state.status === "loading") return <LoadingCard />;
  if (state.status === "error") return <ErrorCard code={state.code} onRetry={retry} />;
  return (
    <>
      <div className="chat" role="log" aria-label="Suhbat">
        {lines === 0 && (
          <div className="block">
            <p className="muted">{managerId === null ? "O'z qo'ng'iroqlaringiz haqida so'rang. Masalan:" : "Bu menejer haqida so'rang. Masalan:"}</p>
            <ul className="starters">
              {(managerId === null ? OWN_STARTERS : LEAD_STARTERS).map((text) => (
                <li key={text}><button type="button" className="button button--quiet" onClick={() => void ask(text)}>{text}</button></li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((message, index) => <Bubble key={index} message={message} at={index === lastAsked ? lastQuestion : undefined} />)}
        {asked !== null && (
          <>
            <Bubble message={{ from: "me", text: asked }} at={lastQuestion} />
            <p className="bubble bubble--ai muted">Javob yozilmoqda…</p>
          </>
        )}
        {restored && <p className="card notice">amoCRM dagi kirish huquqingiz tiklandi.</p>}
      </div>
      {messages.length > 0 && asked === null && (
        asking ? (
          <div className="chat__clear">
            <span>Suhbat o'chirilsinmi?</span>
            <button type="button" className="link" onClick={() => void clear()}>Ha, o'chirilsin</button>
            <button type="button" className="link" onClick={() => setAsking(false)}>Yo'q</button>
          </div>
        ) : <div className="chat__clear"><button type="button" className="link" onClick={() => setAsking(true)}>Suhbatni tozalash</button></div>
      )}
      <form
        className="dock ask"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(draft);
        }}
      >
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <textarea aria-label="Savolingiz" placeholder="Savolingizni yozing" rows={1} maxLength={MAX_QUESTION} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKey} />
        <button type="submit" className="ask__send" aria-label="Yuborish" disabled={asked !== null || draft.trim().length < 2}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </form>
    </>
  );
}

function Bubble({ message, at }: { message: Message; at?: Ref<HTMLDivElement> }) {
  const mine = message.from === "me";
  return (
    <div ref={at} className={mine ? "bubble bubble--me" : "bubble bubble--ai"}>
      <span className="sr-only">{mine ? "Siz:" : "AI-murabbiy:"}</span>
      {mine ? <p>{message.text}</p> : <Answer text={message.text} />}
    </div>
  );
}

// --- The little Markdown Gemini writes ---

const bold = (text: string): ReactNode => text.split(/\*\*(.+?)\*\*/g).map((part, index) => (index % 2 ? <b key={index}>{part}</b> : <Fragment key={index}>{part}</Fragment>));

function Answer({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = (): void => {
    if (items.length > 0) blocks.push(<ul key={blocks.length}>{items.map((item, index) => <li key={index}>{bold(item)}</li>)}</ul>);
    items = [];
  };
  for (const line of text.split("\n").map((raw) => raw.trim())) {
    const item = /^[*•-]\s+(.*)$/.exec(line);
    if (item) {
      items.push(item[1]);
      continue;
    }
    if (line === "") continue;
    flush();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    blocks.push(<p key={blocks.length}>{heading ? <b>{heading[1].replace(/\*\*/g, "")}</b> : bold(line)}</p>);
  }
  flush();
  return <>{blocks}</>;
}
