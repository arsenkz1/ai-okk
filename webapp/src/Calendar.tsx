import type { ReactNode } from "react";
import { shiftMonth, WEEKDAYS } from "./attendance";
import { formatDay, monthName } from "./format";
import { Chevron } from "./icons";

export function MonthSwitch({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const [year, number] = month.split("-").map(Number);
  return (
    <div className="calendar__head">
      <button type="button" className="step step--back" aria-label="Oldingi oy" onClick={() => onChange(shiftMonth(month, -1))}><Chevron /></button>
      <h2 aria-live="polite">{monthName(number)} {year}</h2>
      <button type="button" className="step" aria-label="Keyingi oy" onClick={() => onChange(shiftMonth(month, 1))}><Chevron /></button>
    </div>
  );
}

interface CalendarProps {
  month: string;
  today: string;
  selected: string | null;
  onMonth: (month: string) => void;
  onSelect: (date: string) => void;
  /** What a day shows, its colour, and the same in words. */
  cell: (date: string) => { content: ReactNode; tone?: string; label: string };
  note?: string;
}

export function Calendar({ month, today, selected, onMonth, onSelect, cell, note }: CalendarProps) {
  const [year, number] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const blanks = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  return (
    <section className="card calendar" aria-label={`${monthName(number)} ${year}`}>
      <MonthSwitch month={month} onChange={onMonth} />
      <div className="calendar__grid">
        {WEEKDAYS.map((name) => <span key={name} className="calendar__name" aria-hidden="true">{name}</span>)}
        {Array.from({ length: count }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, "0")}`;
          const { content, tone, label } = cell(date);
          return (
            <button
              key={date}
              type="button"
              className={`day${tone ? ` tone-${tone}` : ""}`}
              style={index === 0 ? { gridColumnStart: blanks + 1 } : undefined}
              aria-pressed={date === selected}
              aria-current={date === today ? "date" : undefined}
              aria-label={`${formatDay(date)}: ${label}`}
              onClick={() => onSelect(date)}
            >
              <span className="day__number">{index + 1}</span>
              {content}
            </button>
          );
        })}
      </div>
      {note && <p className="muted small calendar__note">{note}</p>}
    </section>
  );
}
