import { useState } from "react";
import { formatDateTime } from "./format";
import { Confirm, ErrorCard, LoadingCard, Select } from "./parts";
import type { PeopleData, PersonRow } from "./People";
import { useApi } from "./useApi";
import { useSave } from "./useSave";

/** Mirrors `GET /staff` in src/miniapp/staffRoutes.ts. */
interface StaffPerson {
  id: string;
  name: string;
  role: string | null;
  team: string | null;
  hasPhone: boolean;
  managerId: number | null;
  guessId: number | null;
}

interface StaffTeam {
  name: string;
  leadId: number | null;
  teamId: number | null;
}

interface StaffData {
  configured: boolean;
  attendance: boolean;
  syncedAt: string | null;
  staff: StaffPerson[];
  teams: StaffTeam[];
  deliveries: { sent: number; waiting: Array<{ managerId: number; arrivedAt: string; reason: string | null }> };
}

/** Refusals of the spreadsheet, and the two of our own. */
const REASONS: Record<string, string> = {
  NOT_LINKED: "Jadvaldagi xodimga bog'lanmagan",
  NOT_FOUND: "Jadvalda bunday telefon raqami yo'q",
  BAD_PHONE: "Jadvaldagi telefon raqami noto'g'ri",
  DUPLICATE_PHONE: "Jadvalda bu raqam ikki kishiga yozilgan",
  UNAUTHORIZED: "API kaliti noto'g'ri",
  FUTURE_TIME: "Jadval vaqtni qabul qilmadi, yana yuboriladi",
  TOO_OLD: "24 soatdan oshdi, endi yuborilmaydi",
  UNAVAILABLE: "Jadval javob bermadi, yana yuboriladi",
};

interface StaffSheetProps {
  people: PeopleData;
  onPeopleChanged: () => Promise<void>;
}

/** The attendance spreadsheet: who is who in it, what was sent there, and its teams. */
export function StaffSheet({ people, onPeopleChanged }: StaffSheetProps) {
  const { state, retry, reload } = useApi<StaffData>("/staff");
  const { busy, error, save } = useSave(reload);
  if (state.status === "error") return <ErrorCard code={state.code} onRetry={retry} />;
  if (state.status === "loading") return <LoadingCard />;
  const { data } = state;
  if (!data.configured) {
    return <p className="card notice">Davomat jadvali ulanmagan. Railway sozlamalarida DAVOMAT_API_URL va DAVOMAT_API_KEY ni kiriting.</p>;
  }

  const active = people.people.filter((person) => person.active);
  const nameOf = new Map(people.people.map((person) => [person.id, person.name]));
  const linkedIds = new Set(data.staff.map((person) => person.managerId));
  const unlinked = data.staff.filter((person) => person.managerId === null);
  const linked = data.staff.filter((person) => person.managerId !== null);
  const guesses = unlinked.filter((person) => person.guessId !== null);
  const free = active.filter((person) => !linkedIds.has(person.id));
  const link = (links: Array<{ staffId: string; managerId: number | null }>): void => void save("/staff/link", { links });

  return (
    <>
      <div className="card form">
        <p>{data.staff.length === 0 ? "Ro'yxat hali olinmagan." : `Jadvalda ${data.staff.length} kishi, ${linked.length} tasi bog'langan.`}</p>
        <p className="muted small">
          «Keldim» bosilganda kelgan vaqt shu jadvalga o'zi yoziladi.
          {data.syncedAt && ` Ro'yxat yangilangan: ${formatDateTime(data.syncedAt)}.`}
        </p>
        {!data.attendance && <p className="notice--error small">Bot davomati o'chiq (ATTENDANCE_ENABLED), shuning uchun hozir hech narsa yuborilmaydi.</p>}
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <button type="button" className="button button--quiet" disabled={busy} onClick={() => void save("/staff/refresh", {})}>
          {busy ? "Kuting, yarim daqiqagacha…" : "Ro'yxatni yangilash"}
        </button>
      </div>

      <section className="block">
        <h2>Oxirgi 24 soat</h2>
        <p className="muted small">Jadvalga yuborildi: {data.deliveries.sent}</p>
        {data.deliveries.waiting.length > 0 && (
          <ul className="card list">
            {data.deliveries.waiting.map(({ managerId, arrivedAt, reason }) => (
              <li key={managerId} className="row">
                <span className="row__text">
                  <span className="row__label">{nameOf.get(managerId)}</span>
                  <span className="row__hint">Keldi: {formatDateTime(arrivedAt)}</span>
                  <span className="tag">{reason === null ? "Yuborilmoqda" : REASONS[reason] ?? `Jadval rad etdi: ${reason}`}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {unlinked.length > 0 && (
        <section className="block">
          <h2>Bog'lanmaganlar</h2>
          <p className="muted small">Bu odamlarning kelgan vaqti jadvalga bormaydi. Har biriga ilovadagi xodimni tanlang.</p>
          {guesses.length > 0 && (
            <button type="button" className="button" disabled={busy} onClick={() => link(guesses.map(({ id, guessId }) => ({ staffId: id, managerId: guessId })))}>
              Taxminlarni tasdiqlash: {guesses.length}
            </button>
          )}
          <ul className="card list">
            {unlinked.map((person) => (
              <li key={person.id} className="editor editor--open">
                <StaffPersonText person={person} guess={person.guessId === null ? undefined : nameOf.get(person.guessId)} />
                <Select label="Ilovadagi xodim" all="Tanlanmagan" options={free} value={null} onChange={(managerId) => managerId !== null && link([{ staffId: person.id, managerId }])} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.teams.length > 0 && <SheetTeams key={data.syncedAt} data={data} active={active} people={people} onChanged={async () => { await onPeopleChanged(); await reload(); }} />}

      {linked.length > 0 && (
        <section className="block">
          <h2>Bog'langanlar</h2>
          <ul className="card list">
            {linked.map((person) => (
              <LinkedPerson key={person.id} person={person} manager={nameOf.get(person.managerId!) ?? ""} free={free} busy={busy} onLink={(managerId) => link([{ staffId: person.id, managerId }])} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function StaffPersonText({ person, guess, manager }: { person: StaffPerson; guess?: string; manager?: string }) {
  return (
    <span className="row__text">
      <span className="row__label">{person.name}</span>
      <span className="row__hint">{[person.role, person.team].filter(Boolean).join(", ")}</span>
      {manager && manager !== person.name && <span className="row__hint">Ilovada: {manager}</span>}
      {guess && <span className="row__hint">Taxmin: {guess}</span>}
      {!person.hasPhone && <span className="tag">Jadvalda telefoni yo'q</span>}
    </span>
  );
}

function LinkedPerson({ person, manager, free, busy, onLink }: { person: StaffPerson; manager: string; free: PersonRow[]; busy: boolean; onLink: (managerId: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const options = [{ id: person.managerId!, name: manager }, ...free];
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}><StaffPersonText person={person} manager={manager} /></button>
      {open && !busy && (
        <div className="editor">
          <Select label="Ilovadagi xodim" all="Bog'lanmagan" options={options} value={person.managerId} onChange={onLink} />
        </div>
      )}
    </li>
  );
}

interface SheetTeamsProps {
  data: StaffData;
  active: PersonRow[];
  people: PeopleData;
  onChanged: () => Promise<void>;
}

function SheetTeams({ data, active, people, onChanged }: SheetTeamsProps) {
  const [chosen, setChosen] = useState<Record<string, number | null>>({});
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, save } = useSave(onChanged);
  const teams = data.teams.map((team) => ({ ...team, leadId: team.name in chosen ? chosen[team.name] : team.leadId }));
  const leadIds = teams.flatMap((team) => team.leadId ?? []);
  const repeated = new Set(leadIds).size !== leadIds.length;
  const candidates = active.filter((person) => person.role !== "ROP");

  return (
    <section className="block">
      <h2>Jadvaldagi jamoalar</h2>
      <p className="muted small">Rahbarlarni tekshiring va jamoalarni ilovaga ko'chiring.</p>
      <div className="card form">
        {teams.map((team) => {
          const members = data.staff.filter((person) => person.team === team.name);
          const ready = members.filter((person) => person.managerId !== null).length;
          const current = people.teams.find((item) => item.id === team.teamId);
          return (
            <div key={team.name} className="form form--plain">
              <span className="row__text">
                <span className="row__label">{team.name}</span>
                <span className="row__hint">{members.length} kishi, {ready} tasi bog'langan</span>
                {current?.name !== team.name && <span className="row__hint">{current ? `«${current.name}» shu nomni oladi` : "Yangi jamoa ochiladi"}</span>}
              </span>
              <Select label="Rahbar" all="Rahbarsiz" options={candidates} value={team.leadId} onChange={(leadId) => setChosen({ ...chosen, [team.name]: leadId })} />
            </div>
          );
        })}
        {repeated && <p className="notice--error small" role="alert">Bitta odam ikki jamoaga rahbar qilib tanlangan.</p>}
        {error && <p className="notice--error small" role="alert">{error}</p>}
        {done && <p className="small" role="status">{done}</p>}
        <Confirm
          label={busy ? "Saqlanmoqda…" : "Jamoalarni ko'chirish"}
          question="Bog'langan xodimlar jadvaldagi jamoasiga o'tadi, rahbarlar «Jamoa rahbari» rolini oladi. Boshqa jamoalar o'zgarmaydi."
          yes="Ha, ko'chirish"
          busy={busy || repeated}
          onYes={() => void save<{ teams: number; moved: number }>("/staff/teams", { teams: teams.map(({ name, leadId }) => ({ name, leadId })) })
            .then((result) => result && setDone(`Tayyor: ${result.teams} ta jamoa, ${result.moved} kishi ko'chirildi.`))}
        />
      </div>
    </section>
  );
}
