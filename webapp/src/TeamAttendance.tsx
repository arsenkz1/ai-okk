import { useCallback, useRef, useState } from "react";
import { apiPost } from "./api";
import { SOURCE_LABELS, STATUS_LABELS, todayDate, type Day, type DayStatus, type Person, type TeamMonth } from "./attendance";
import { AttendanceSettings } from "./AttendanceSettings";
import { Calendar } from "./Calendar";
import { errorText } from "./errors";
import { formatDay, formatDistance, formatMinute, formatTime, parseMinute } from "./format";
import { personCell } from "./MyAttendance";
import { Chips, ErrorCard, LoadingCard, Select } from "./parts";
import { Schedules } from "./Schedules";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

const TABS = [
  { id: "calendar", label: "Kalendar" },
  { id: "schedule", label: "Ish jadvali" },
  { id: "settings", label: "Sozlamalar" },
] as const;

/** The statuses worth counting; tapping one filters by it. */
const COUNTED = ["on_time", "late", "absent"] as const;
type Counted = (typeof COUNTED)[number];

/** Whoever needs attention comes first. */
const ORDER: DayStatus[] = ["absent", "late", "waiting", "on_time", "planned", "off", "unscheduled"];

export function TeamAttendance({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("calendar");
  const [month, setMonth] = useState(() => todayDate().slice(0, 7));
  const { state, retry, reload } = useApi<TeamMonth>(`/attendance/month?month=${month}`);
  const [editing, setEditing] = useState(false);
  const data = state.status === "ready" ? state.data : null;

  return (
    <main className="screen">
      {!editing && (
        <>
          <ScreenHeader title="Davomat" note="Kim qachon ishga keldi" icon="attendance" onBack={onBack} />
          <Chips label="Bo'lim" options={TABS} value={tab} onChange={setTab} />
        </>
      )}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {data && data.offices.length === 0 && tab !== "settings" && (
        <div className="card notice">
          <p>Ofis manzili kiritilmagan, shuning uchun hali hech kim kelganini belgilay olmaydi.</p>
          <button type="button" className="button" onClick={() => setTab("settings")}>Ofis qo'shish</button>
        </div>
      )}
      {tab === "calendar" && state.status !== "error" && (
        <CalendarTab data={data} month={month} onMonth={setMonth} onChanged={reload} />
      )}
      {tab !== "calendar" && state.status === "loading" && <LoadingCard />}
      {tab === "schedule" && data && <Schedules people={data.people} onEditing={setEditing} onChanged={reload} />}
      {tab === "settings" && data && <AttendanceSettings offices={data.offices} settings={data.settings} onChanged={reload} />}
    </main>
  );
}

interface CalendarTabProps {
  data: TeamMonth | null;
  month: string;
  onMonth: (month: string) => void;
  onChanged: () => Promise<void>;
}

function CalendarTab({ data, month, onMonth, onChanged }: CalendarTabProps) {
  const today = todayDate();
  const [selected, setSelected] = useState(today);
  const [teamId, setTeamId] = useState<number | null>(null);
  const [personId, setPersonId] = useState<number | null>(null);
  const [status, setStatus] = useState<Counted | null>(null);

  // The filters keep their names while another month loads.
  const lastPeople = useRef<Person[]>([]);
  if (data) lastPeople.current = data.people;
  const people = lastPeople.current;
  const teams = [...new Map(people.flatMap((person) => (person.teamId === null ? [] : [[person.teamId, person.team ?? ""] as const])))]
    .map(([id, name]) => ({ id, name }));
  const inTeam = people.filter((person) => teamId === null || person.teamId === teamId);
  const visible = new Map(inTeam.filter((person) => personId === null || person.id === personId).map((person) => [person.id, person]));

  const days = (data?.days ?? []).filter((day) => visible.has(day.managerId));
  const byDate = new Map<string, Day[]>();
  for (const day of days) {
    const list = byDate.get(day.date);
    if (list) list.push(day);
    else byDate.set(day.date, [day]);
  }

  const changeMonth = (next: string): void => {
    onMonth(next);
    setSelected(today.startsWith(next) ? today : `${next}-01`);
  };

  const rows = (byDate.get(selected) ?? [])
    .filter((day) => status === null || day.status === status)
    .sort((left, right) => ORDER.indexOf(left.status) - ORDER.indexOf(right.status)
      || (left.arrivedAt ?? "").localeCompare(right.arrivedAt ?? ""));

  return (
    <>
      <div className="filters filters--pair">
        <Select label="Jamoa" all="Barchasi" options={teams} value={teamId} onChange={(id) => { setTeamId(id); setPersonId(null); }} />
        <Select label="Menejer" all="Barchasi" options={inTeam} value={personId} onChange={setPersonId} />
      </div>
      <div className="block">
        <p className="muted small" id="totals">Oy bo'yicha jami. Bosing, kalendar shu holatni ko'rsatadi</p>
        <div className="counts" role="group" aria-labelledby="totals">
          {COUNTED.map((item) => (
            <button key={item} type="button" className={`count tone-${item}`} aria-pressed={status === item} onClick={() => setStatus(status === item ? null : item)}>
              <b>{data ? days.filter((day) => day.status === item).length : "…"}</b>
              <span>{STATUS_LABELS[item]}</span>
            </button>
          ))}
        </div>
      </div>
      <Calendar
        month={month}
        today={today}
        selected={selected}
        onMonth={changeMonth}
        onSelect={setSelected}
        cell={(date) => {
          const list = byDate.get(date) ?? [];
          if (status !== null) return countCell(list, status);
          return personId === null ? groupCell(list) : personCell(list[0]);
        }}
        note={status === null && personId === null ? "Masalan, 5/6: 6 kishidan 5 tasi keldi" : undefined}
      />
      <section className="block">
        <h2 aria-live="polite">{formatDay(selected)}{selected === today && ", bugun"}</h2>
        {!data ? <LoadingCard /> : rows.length === 0 ? (
          <p className="card notice">
            {status !== null ? `«${STATUS_LABELS[status]}» holatida hech kim yo'q.` : "Bu kunga ish jadvali belgilanmagan."}
          </p>
        ) : (
          <ul className="card list">
            {rows.map((day) => (
              <DayRow key={`${day.managerId}:${day.date}`} day={day} person={visible.get(day.managerId)!} onChanged={onChanged} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function countCell(list: Day[], status: Counted) {
  const count = list.filter((day) => day.status === status).length;
  return {
    content: count > 0 && <span className="day__note">{count}</span>,
    tone: count > 0 ? status : undefined,
    label: `${STATUS_LABELS[status]}: ${count}`,
  };
}

/** Everybody's day: how many came out of how many, and the split as a bar. */
function groupCell(list: Day[]) {
  const count = (status: DayStatus): number => list.filter((day) => day.status === status).length;
  const parts = COUNTED.map((status) => ({ status, count: count(status) }));
  const came = parts[0].count + parts[1].count;
  const expected = came + parts[2].count + count("waiting");
  if (expected === 0) {
    const planned = count("planned");
    return { content: null, label: planned > 0 ? `rejada ${planned}` : "ish kuni emas" };
  }
  return {
    content: (
      <>
        <span className="day__note">{came}/{expected}</span>
        <span className="day__bar" aria-hidden="true">
          {parts.map((part) => part.count > 0 && <i key={part.status} className={`fill-${part.status}`} style={{ flexGrow: part.count }} />)}
        </span>
      </>
    ),
    label: `${expected} kishidan ${came} tasi keldi, ${parts[1].count} tasi kechikdi`,
  };
}

function DayRow({ day, person, onChanged }: { day: Day; person: Person; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const details = [
    day.shift && `Ish vaqti ${formatMinute(day.shift.start)}–${formatMinute(day.shift.end)}`,
    day.source && SOURCE_LABELS[day.source],
    day.office && day.distanceMeters !== null && `«${day.office}»: ${formatDistance(day.distanceMeters)}`,
  ].filter(Boolean).join(", ");
  const close = useCallback(() => setOpen(false), []);

  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="row__text">
          <span className="row__label">{person.name}</span>
          {details && <span className="row__hint">{details}</span>}
        </span>
        <span className="row__end">
          {day.arrivedAt && <b>{formatTime(day.arrivedAt)}</b>}
          <span className={`badge tone-${day.status}`}>{day.lateMinutes === null ? STATUS_LABELS[day.status] : `${day.lateMinutes} daq kech`}</span>
        </span>
      </button>
      {open && <DayEditor day={day} onChanged={onChanged} onClose={close} />}
    </li>
  );
}

function DayEditor({ day, onChanged, onClose }: { day: Day; onChanged: () => Promise<void>; onClose: () => void }) {
  const [time, setTime] = useState(formatMinute(day.shift?.start ?? 9 * 60));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minute = parseMinute(time);
  // Nobody has arrived tomorrow yet.
  const past = day.date <= todayDate();

  async function save(mark: object): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await apiPost("/attendance/day", { managerId: day.managerId, date: day.date, ...mark });
      await onChanged();
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  }

  return (
    <div className="editor">
      {past && (
        <div className="editor__line">
          <label className="field">
            <span>Kelgan vaqti</span>
            <input type="time" value={time} onChange={(event) => setTime(event.target.value)} />
          </label>
          <button type="button" className="button" disabled={busy || minute === null} onClick={() => void save({ mark: "came", minute })}>Keldi</button>
        </div>
      )}
      {day.status !== "off" && (
        <button type="button" className="button button--quiet" disabled={busy} onClick={() => void save({ mark: "off" })}>Dam olish kuni qilish</button>
      )}
      {(day.arrivedAt || day.status === "off") && (
        <button type="button" className="button button--quiet" disabled={busy} onClick={() => void save({ mark: "clear" })}>Belgini olib tashlash</button>
      )}
      {error && <p className="notice--error small" role="alert">{error}</p>}
    </div>
  );
}
