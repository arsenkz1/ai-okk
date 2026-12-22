import { useCallback, useRef, useState } from "react";
import type { Period } from "./api";
import { CallEditor } from "./CallEditor";
import { formatCallLength, formatDateTime } from "./format";
import { Chevron } from "./icons";
import { Chips, ErrorCard, LoadingCard, PERIODS, Select, useOwner } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

/** Mirrors src/miniapp/calls.ts. */
interface CallRow {
  id: number;
  startedAt: string;
  durationSeconds: number;
  direction: string;
  score: number | null;
  manager: string | null;
  deal: string | null;
}

interface CallList {
  scope: "own" | "team" | "company";
  managers: Array<{ id: number; name: string }>;
  calls: CallRow[];
  hasMore: boolean;
}

export interface CallReview extends CallRow {
  managerId: number | null;
  dealId: number | null;
  dealUrl: string | null;
  summary: string | null;
  criteria: Array<{ key: string; label: string; score: number; low: boolean }>;
  strengths: string[];
  weaknesses: string[];
  advice: string[];
}

const PAGE = 30;
const SORTS = [{ id: "new", label: "Yangilari" }, { id: "score", label: "Past ballilar" }] as const;

interface CallsProps {
  onBack: () => void;
  /** Where to start when opened from a manager's card. */
  start?: { period: Period; managerId: number };
}

export function Calls({ onBack, start }: CallsProps) {
  const [period, setPeriod] = useState<Period>(start?.period ?? "week");
  const [managerId, setManagerId] = useState<number | null>(start?.managerId ?? null);
  const [sort, setSort] = useState<"new" | "score">("new");
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<number | null>(null);
  const leftAt = useRef(0);
  const closeCall = useCallback(() => setOpenId(null), []);

  const filter = `period=${period}&sort=${sort}${managerId === null ? "" : `&managerId=${managerId}`}`;
  const { state, retry, reload } = useApi<CallList>(`/calls?${filter}&limit=${limit}`);

  // Asking for more must not hide the calls already on screen.
  const shown = useRef<{ filter: string; list: CallList } | null>(null);
  if (state.status === "ready") shown.current = { filter, list: state.data };
  const list = shown.current?.filter === filter ? shown.current.list : null;
  const managers = shown.current?.list.managers ?? [];

  if (openId !== null) return <CallScreen id={openId} managers={managers} onBack={closeCall} onChanged={reload} />;

  const change = <T,>(set: (value: T) => void) => (value: T): void => {
    set(value);
    setLimit(PAGE);
  };

  return (
    <main className="screen">
      <ScreenHeader title="Qo'ng'iroqlar" note="Tahlil qilingan suhbatlar" icon="calls" onBack={onBack} scrollTo={leftAt.current} />
      <div className="filters">
        <Chips label="Davr" options={PERIODS} value={period} onChange={change(setPeriod)} />
        <Chips label="Tartib" options={SORTS} value={sort} onChange={change(setSort)} />
        {managers.length > 0 && (
          <Select label="Menejer" all="Hammasi" options={managers} value={managerId} onChange={change(setManagerId)} />
        )}
      </div>
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {!list && state.status === "loading" && <LoadingCard />}
      {list && list.calls.length === 0 && (
        <p className="card notice">Bu davrda tahlil qilingan qo'ng'iroq yo'q. Boshqa davrni tanlang.</p>
      )}
      {list && list.calls.length > 0 && (
        <ul className="card list">
          {list.calls.map((call) => (
            <li key={call.id}>
              <button type="button" className="row" onClick={() => { leftAt.current = window.scrollY; setOpenId(call.id); }}>
                <Score value={call.score} />
                <span className="row__text">
                  <span className="row__label">{list.scope === "own" ? call.deal ?? "Bitimsiz" : call.manager ?? "Noma'lum"}</span>
                  <span className="row__hint">
                    {formatDateTime(call.startedAt)}, {formatCallLength(call.durationSeconds)}
                    {list.scope !== "own" && call.deal && <><br />{call.deal}</>}
                  </span>
                </span>
                <Chevron />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list?.hasMore && (
        <button type="button" className="button button--quiet" disabled={state.status === "loading"} onClick={() => setLimit(limit + PAGE)}>
          {state.status === "loading" ? "Yuklanmoqda…" : "Yana ko'rsatish"}
        </button>
      )}
    </main>
  );
}

function Score({ value }: { value: number | null }) {
  return <span className="score"><b>{value ?? "—"}</b><small>ball</small></span>;
}

interface CallScreenProps {
  id: number;
  managers: CallList["managers"];
  onBack: () => void;
  /** Refreshes the list behind this screen. */
  onChanged: () => Promise<void>;
}

function CallScreen({ id, managers, onBack, onChanged }: CallScreenProps) {
  const { state, retry, reload } = useApi<CallReview>(`/calls/${id}`);
  const [editing, setEditing] = useState(false);
  const stopEditing = useCallback(() => setEditing(false), []);
  const isOwner = useOwner();
  const call = state.status === "ready" ? state.data : null;
  if (call && editing) {
    return (
      <CallEditor
        call={call}
        managers={managers}
        onBack={stopEditing}
        onSaved={async () => {
          await onChanged();
          await reload();
        }}
        onDeleted={async () => {
          await onChanged();
          onBack();
        }}
      />
    );
  }
  return (
    <main className="screen">
      <ScreenHeader
        title="Suhbat tahlili"
        note={call ? `${formatDateTime(call.startedAt)}, ${formatCallLength(call.durationSeconds)}` : undefined}
        onBack={onBack}
      />
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {call && (
        <>
          <section className="card review">
            <p className="review__score"><b>{call.score ?? "—"}</b> / 100</p>
            <div>
              {call.manager && <p className="row__label">{call.manager}</p>}
              {call.deal && (call.dealUrl
                ? <a className="textlink" href={call.dealUrl} target="_blank" rel="noreferrer">{call.deal}</a>
                : <p>{call.deal}</p>)}
            </div>
          </section>
          {call.summary && <TextBlock title="Xulosa" items={[call.summary]} />}
          <TextBlock title="Keyingi safar shunday qiling" items={call.advice} />
          {call.criteria.length > 0 && (
            <section className="block">
              <h2>Mezonlar</h2>
              <ul className="card bars">
                {call.criteria.map(({ label, score, low }) => (
                  <li key={label} className={low ? "bars__low" : undefined}>
                    <span>{label}{low && <em> past</em>}</span>
                    <b>{score} / 10</b>
                    <i aria-hidden="true"><span style={{ width: `${Math.min(100, score * 10)}%` }} /></i>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <TextBlock title="Yaxshi chiqqan" items={call.strengths} />
          <TextBlock title="Yaxshilash kerak" items={call.weaknesses} />
          {isOwner && <button type="button" className="button button--quiet" onClick={() => setEditing(true)}>Tahrirlash</button>}
        </>
      )}
    </main>
  );
}

function TextBlock({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="block">
      <h2>{title}</h2>
      <ul className="card texts">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </section>
  );
}
