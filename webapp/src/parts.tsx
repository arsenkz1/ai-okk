import { createContext, useContext, useState, type ReactNode } from "react";
import type { ErrorCode, Period } from "./api";
import { ERRORS } from "./errors";
import { formatNumber, talkTimeParts } from "./format";

/** Small pieces shared by several screens. */

/** Whether the chief administrator is looking: they may edit and delete everything. */
export const OwnerContext = createContext(false);
export const useOwner = (): boolean => useContext(OwnerContext);

export function ErrorCard({ code, onRetry }: { code: ErrorCode; onRetry: () => void }) {
  const { title, text } = ERRORS[code] ?? ERRORS.internal;
  return (
    <div className="card notice" role="alert">
      <p>{title}. {text}</p>
      <button type="button" className="button button--quiet" onClick={onRetry}>Qayta urinish</button>
    </div>
  );
}

export function LoadingCard() {
  return (
    <div className="card notice" role="status">
      <span className="wait" />
      <span className="wait wait--short" />
      <span className="sr-only">Yuklanmoqda</span>
    </div>
  );
}

interface ChipsProps<T extends string> {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}

export function Chips<T extends string>({ label, options, value, onChange }: ChipsProps<T>) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" className="chip" aria-pressed={option.id === value} onClick={() => onChange(option.id)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export const PERIODS: ReadonlyArray<{ id: Period; label: string }> = [
  { id: "day", label: "Bugun" },
  { id: "week", label: "7 kun" },
  { id: "month", label: "Oy" },
];

interface SelectProps {
  label: string;
  all: string;
  options: ReadonlyArray<{ id: number; name: string }>;
  value: number | null;
  onChange: (value: number | null) => void;
}

export function Select({ label, all, options, value, onChange }: SelectProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
        <option value="">{all}</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
  );
}

// --- Tiles ---

export interface CallFigures {
  calls: { total: number; connected: number; talkSeconds: number } | null;
  analyzed: number;
  avgScore: number | null;
}

/** Calls, talk time and score; null while they load. */
export function CallTiles({ figures }: { figures: CallFigures | null }) {
  const volume = figures?.calls;
  const loading = !figures;
  const noPbx = "OnlinePBX javob bermadi";
  return (
    <>
      <Tile
        label="Qo'ng'iroqlar"
        loading={loading}
        value={volume ? formatNumber(volume.total) : null}
        note={volume ? `${formatNumber(volume.connected)} tasi ulandi` : noPbx}
      />
      <Tile
        label="Suhbat vaqti"
        loading={loading}
        value={volume ? <TalkTime seconds={volume.talkSeconds} /> : null}
        note={volume ? (volume.connected > 0 ? `O'rtacha ${averageTalk(volume.talkSeconds / volume.connected)}` : "Suhbat bo'lmadi") : noPbx}
      />
      <Tile
        label="O'rtacha ball"
        loading={loading}
        value={figures?.avgScore != null ? <>{figures.avgScore}<small> / 100</small></> : null}
        note={figures?.analyzed ? `${formatNumber(figures.analyzed)} ta tahlil` : "Tahlil hali yo'q"}
      />
    </>
  );
}

function TalkTime({ seconds }: { seconds: number }) {
  return talkTimeParts(seconds).map(([value, unit]) => <span key={unit}>{value}<small> {unit} </small></span>);
}

const averageTalk = (seconds: number): string => (
  seconds < 60 ? `${Math.round(seconds)} soniya` : talkTimeParts(seconds).map((part) => part.join(" ")).join(" ")
);

interface TileProps {
  label: string;
  value: ReactNode;
  note: string;
  loading?: boolean;
  action?: ReactNode;
}

export function Tile({ label, value, note, loading, action }: TileProps) {
  return (
    <div className="card tile" aria-busy={loading || undefined}>
      <dt>{label}</dt>
      {loading ? (
        <dd className="tile__wait"><span className="sr-only">Yuklanmoqda</span></dd>
      ) : (
        <>
          <dd className="tile__value">{value ?? "—"}</dd>
          <dd className="tile__note">{note}</dd>
          {action && <dd>{action}</dd>}
        </>
      )}
    </div>
  );
}

// --- Fields ---

interface AmountProps {
  label: string;
  value: string;
  onChange: (digits: string) => void;
  maxLength?: number;
  error?: string;
}

/** Whole numbers, grouped by thousands while typing. */
export function Amount({ label, value, onChange, maxLength = 12, error }: AmountProps) {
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

interface DigitsProps {
  label: string;
  value: string;
  onChange: (digits: string) => void;
  maxLength: number;
  hint?: string;
}

/** An identifier: digits as they are, without grouping. */
export function Digits({ label, value, onChange, maxLength, hint }: DigitsProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="text" inputMode="numeric" autoComplete="off" value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, maxLength))} />
      {hint && <small className="muted small">{hint}</small>}
    </label>
  );
}

interface ConfirmProps {
  label: string;
  /** What will happen, said before it does. */
  question: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
}

/** For what cannot be taken back: the first tap only asks. */
export function Confirm({ label, question, yes, busy, onYes }: ConfirmProps) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="button button--quiet" disabled={busy} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="confirm" role="group" aria-label={label}>
      <p>{question}</p>
      <div className="editor__line">
        <button type="button" className="button button--quiet" autoFocus disabled={busy} onClick={() => setAsking(false)}>Bekor qilish</button>
        <button type="button" className="button" disabled={busy} onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
      </div>
    </div>
  );
}
