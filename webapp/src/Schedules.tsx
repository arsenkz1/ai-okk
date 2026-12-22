import { useCallback, useState } from "react";
import { apiPost } from "./api";
import { todayDate, WEEKDAYS, type Person, type WeekSchedule } from "./attendance";
import { errorText } from "./errors";
import { formatMinute, parseMinute } from "./format";
import { ScreenHeader } from "./ScreenHeader";

interface SchedulesProps {
  people: Person[];
  /** The editor takes the whole screen, header included. */
  onEditing: (editing: boolean) => void;
  onChanged: () => Promise<void>;
}

/** Tick one manager or many, then give them all the same week. */
export function Schedules({ people, onEditing, onChanged }: SchedulesProps) {
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [editing, setEditing] = useState(false);
  const all = chosen.size === people.length;

  const toggle = (id: number): void => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };
  const setEditor = useCallback((value: boolean) => {
    setEditing(value);
    onEditing(value);
  }, [onEditing]);
  const close = useCallback(() => setEditor(false), [setEditor]);

  if (editing) {
    return (
      <ScheduleEditor
        people={people.filter((person) => chosen.has(person.id))}
        onBack={close}
        onSaved={async () => {
          await onChanged();
          setChosen(new Set());
          close();
        }}
      />
    );
  }

  return (
    <>
      <div className="block">
        <div className="block__head">
          <h2>Menejerlar</h2>
          <button type="button" className="link" onClick={() => setChosen(new Set(all ? [] : people.map((person) => person.id)))}>
            {all ? "Tanlovni bekor qilish" : "Hammasini tanlash"}
          </button>
        </div>
        <ul className="card list">
          {people.map((person) => (
            <li key={person.id}>
              <label className="row">
                <input type="checkbox" checked={chosen.has(person.id)} onChange={() => toggle(person.id)} />
                <span className="row__text">
                  <span className="row__label">{person.name}</span>
                  <span className="row__hint">{describe(person.schedule)}</span>
                  {!person.linked && <span className="tag">Telegram ulanmagan</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="dock">
        <button type="button" className="button" disabled={chosen.size === 0} onClick={() => setEditor(true)}>
          {chosen.size === 0 ? "Menejerlarni tanlang" : `Jadval qo'yish (${chosen.size})`}
        </button>
      </div>
    </>
  );
}

/** "Du–Ju 09:00–18:00, Sh 10:00–15:00": equal neighbouring days go together. */
export function describe(schedule: WeekSchedule | null): string {
  if (!schedule) return "Jadval yo'q";
  const groups: Array<{ from: number; to: number; time: string }> = [];
  schedule.forEach((shift, index) => {
    if (!shift) return;
    const time = `${formatMinute(shift.start)}–${formatMinute(shift.end)}`;
    const last = groups[groups.length - 1];
    if (last && last.to === index - 1 && last.time === time) last.to = index;
    else groups.push({ from: index, to: index, time });
  });
  if (groups.length === 0) return "Ish kuni yo'q";
  return groups
    .map(({ from, to, time }) => `${from === to ? WEEKDAYS[from] : `${WEEKDAYS[from]}–${WEEKDAYS[to]}`} ${time}`)
    .join(", ");
}

const FULL_DAYS = ["Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba", "Yakshanba"];

interface EditableDay {
  works: boolean;
  start: string;
  end: string;
}

function editable(schedule: WeekSchedule | null): EditableDay[] {
  const source = schedule ?? WEEKDAYS.map((_, index) => (index < 6 ? { start: 9 * 60, end: 18 * 60 } : null));
  const usual = source.find((shift) => shift !== null) ?? { start: 9 * 60, end: 18 * 60 };
  return source.map((shift) => {
    const { start, end } = shift ?? usual;
    return { works: shift !== null, start: formatMinute(start), end: formatMinute(end) };
  });
}

function ScheduleEditor({ people, onBack, onSaved }: { people: Person[]; onBack: () => void; onSaved: () => Promise<void> }) {
  const [days, setDays] = useState(() => editable(people[0].schedule));
  const [from, setFrom] = useState(todayDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (index: number, patch: Partial<EditableDay>): void => setDays(days.map((day, at) => (at === index ? { ...day, ...patch } : day)));
  const wrong = days.map((day) => {
    const start = parseMinute(day.start);
    const end = parseMinute(day.end);
    return day.works && (start === null || end === null || start >= end);
  });
  const first = days.find((day) => day.works);

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await apiPost("/attendance/schedule", {
        managerIds: people.map((person) => person.id),
        effectiveFrom: from,
        days: days.map((day) => (day.works ? { start: parseMinute(day.start), end: parseMinute(day.end) } : null)),
      });
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader
        title="Ish jadvali"
        note={people.length === 1 ? people[0].name : `${people.length} menejer: ${people.slice(0, 3).map((person) => person.name).join(", ")}${people.length > 3 ? " va boshqalar" : ""}`}
        onBack={onBack}
      />
      <ul className="card list week">
        {days.map((day, index) => (
          <li key={FULL_DAYS[index]}>
            <label className="week__day">
              <input type="checkbox" checked={day.works} onChange={() => change(index, { works: !day.works })} />
              <span>{FULL_DAYS[index]}</span>
            </label>
            {day.works ? (
              <span className="week__time">
                <input type="time" aria-label={`${FULL_DAYS[index]}, boshlanishi`} aria-invalid={wrong[index]} value={day.start} onChange={(event) => change(index, { start: event.target.value })} />
                <span aria-hidden="true">–</span>
                <input type="time" aria-label={`${FULL_DAYS[index]}, tugashi`} aria-invalid={wrong[index]} value={day.end} onChange={(event) => change(index, { end: event.target.value })} />
              </span>
            ) : <span className="week__time muted">Dam olish</span>}
          </li>
        ))}
      </ul>
      {first && (
        <button type="button" className="button button--quiet" onClick={() => setDays(days.map((day) => ({ ...day, start: first.start, end: first.end })))}>
          Hamma kunga {first.start}–{first.end}
        </button>
      )}
      <div className="card form">
        <label className="field">
          <span>Qaysi kundan boshlab</span>
          <input type="date" value={from} min={todayDate()} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <p className="muted small">Shu kungacha bo'lgan davomat o'zgarmaydi.</p>
      </div>
      {wrong.some(Boolean) && <p className="notice--error" role="alert">Tugash vaqti boshlanishidan keyin bo'lishi kerak.</p>}
      {error && <p className="notice--error" role="alert">{error}</p>}
      <button type="button" className="button" disabled={busy || wrong.some(Boolean) || from < todayDate()} onClick={() => void save()}>
        {busy ? "Saqlanmoqda…" : "Saqlash"}
      </button>
    </>
  );
}
