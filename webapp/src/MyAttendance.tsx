import { useState } from "react";
import { STATUS_LABELS, todayDate, type Day } from "./attendance";
import { Calendar } from "./Calendar";
import { CheckIn } from "./CheckIn";
import { formatDay, formatMinute, formatTime } from "./format";
import { ErrorCard, LoadingCard } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

export function MyAttendance({ onBack }: { onBack: () => void }) {
  const [month, setMonth] = useState(() => todayDate().slice(0, 7));
  const [selected, setSelected] = useState(todayDate);
  const { state, retry, reload } = useApi<{ today: string; days: Day[] }>(`/attendance/me?month=${month}`);
  const days = new Map((state.status === "ready" ? state.data.days : []).map((day) => [day.date, day]));
  const day = days.get(selected);

  return (
    <main className="screen">
      <ScreenHeader title="Mening davomatim" icon="attendance" onBack={onBack} />
      <CheckIn onDone={reload} />
      {state.status === "error" ? <ErrorCard code={state.code} onRetry={retry} /> : (
        <Calendar
          month={month}
          today={todayDate()}
          selected={selected}
          onMonth={setMonth}
          onSelect={setSelected}
          cell={(date) => personCell(days.get(date))}
        />
      )}
      {state.status === "loading" && <LoadingCard />}
      {day && (
        <section className="card notice" aria-live="polite">
          <p>
            <b>{formatDay(day.date)}</b><br />
            {STATUS_LABELS[day.status]}
            {day.arrivedAt && `, ${formatTime(day.arrivedAt)} da keldingiz`}
            {day.lateMinutes !== null && ` (${day.lateMinutes} daq)`}
            {day.shift && <><br /><span className="muted small">Ish vaqti {formatMinute(day.shift.start)}–{formatMinute(day.shift.end)}</span></>}
          </p>
        </section>
      )}
    </main>
  );
}

/** One person's day: the time of arrival, or a word for its absence. */
export function personCell(day: Day | undefined) {
  if (!day || day.status === "unscheduled") return { content: null, label: STATUS_LABELS.unscheduled };
  const time = day.arrivedAt ? formatTime(day.arrivedAt) : null;
  const short = { absent: "yo'q", off: "dam", waiting: "...", planned: null, on_time: time, late: time, unscheduled: null }[day.status];
  return {
    content: short && <span className="day__note">{short}</span>,
    tone: day.status,
    label: time ? `${STATUS_LABELS[day.status]}, ${time}` : STATUS_LABELS[day.status],
  };
}
