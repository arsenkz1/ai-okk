import type { ErrorCode, Period } from "./api";
import { ERRORS } from "./errors";

/** Small pieces shared by several screens. */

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
