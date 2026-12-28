import { useCallback, useRef, useState } from "react";
import { ChangeLog } from "./ChangeLog";
import { formatNumber } from "./format";
import { Chevron } from "./icons";
import { NewPerson } from "./NewPerson";
import { Chips, Confirm, ErrorCard, LoadingCard, Select, useOwner } from "./parts";
import { PersonScreen } from "./PersonScreen";
import { ScreenHeader } from "./ScreenHeader";
import { StaffSheet } from "./StaffSheet";
import { TeamForm } from "./TeamForm";
import { useApi } from "./useApi";
import { useSave } from "./useSave";

/** Mirrors src/miniapp/people.ts. */
export type PersonRole = "MANAGER" | "TEAMLEAD" | "ROP";

export interface PersonRow {
  id: number;
  name: string;
  role: PersonRole;
  teamId: number | null;
  active: boolean;
  inReports: boolean;
  telegram: "linked" | "issued" | "none";
  amoUserId: number | null;
  internalNumber: string | null;
  syncLocked: boolean;
  rate: number | null;
}

export interface TeamRow {
  id: number;
  name: string;
  leadId: number | null;
}

interface AdminRow {
  telegramUserId: string;
  name: string | null;
  addedBy: string | null;
  owner: boolean;
}

export interface PeopleData {
  can: { manage: boolean; rates: boolean; reports: boolean };
  you: string;
  people: PersonRow[];
  teams: TeamRow[];
  admins: AdminRow[];
}

export const ROLE_NAMES: Record<PersonRole, string> = { MANAGER: "Menejer", TEAMLEAD: "Jamoa rahbari", ROP: "ROP" };

const TABS = [
  { id: "people", label: "Hamma" },
  { id: "teams", label: "Jamoalar" },
  { id: "admins", label: "Adminlar" },
  { id: "log", label: "Jurnal" },
  { id: "sheet", label: "Davomat jadvali" },
] as const;

export function People({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("people");
  const [filters, setFilters] = useState<Filters>({ text: "", teamId: null, state: null });
  const [openId, setOpenId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const isOwner = useOwner();
  const leftAt = useRef(0);
  const close = useCallback(() => {
    setOpenId(null);
    setAdding(false);
  }, []);
  const { state, retry, reload } = useApi<PeopleData>("/people");
  const data = state.status === "ready" ? state.data : null;

  const open = data?.people.find((person) => person.id === openId);
  if (data && open) return <PersonScreen person={open} data={data} onBack={close} onChanged={reload} />;

  if (data && adding) {
    return (
      <NewPerson
        teams={data.teams}
        onBack={close}
        onChanged={reload}
        onAdded={(id) => {
          setAdding(false);
          setOpenId(id);
        }}
      />
    );
  }

  const showPerson = (id: number): void => {
    leftAt.current = window.scrollY;
    setOpenId(id);
  };

  return (
    <main className="screen">
      <ScreenHeader title="Xodimlar" note={data?.can.manage === false ? "O'zgartirish uchun odamni bosing" : undefined} icon="users" onBack={onBack} scrollTo={leftAt.current} />
      {data?.can.manage && <Chips label="Bo'lim" options={isOwner ? TABS : TABS.filter((item) => item.id !== "sheet")} value={tab} onChange={setTab} />}
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {data && isOwner && tab === "people" && <button type="button" className="button button--quiet" onClick={() => setAdding(true)}>Xodim qo'shish</button>}
      {data && tab === "people" && <PeopleList data={data} filters={filters} onFilters={setFilters} onOpen={showPerson} />}
      {data && tab === "teams" && <Teams data={data} onChanged={reload} />}
      {data && tab === "admins" && <Admins data={data} onChanged={reload} />}
      {data && tab === "log" && <ChangeLog />}
      {data && isOwner && tab === "sheet" && <StaffSheet people={data} onPeopleChanged={reload} />}
    </main>
  );
}

// --- People ---

interface Filters {
  text: string;
  teamId: number | null;
  state: number | null;
}

/** What usually needs attention; people who left are only in the last one. */
const STATES: ReadonlyArray<{ id: number; name: string; show: (can: PeopleData["can"]) => boolean; test: (person: PersonRow) => boolean }> = [
  { id: 1, name: "Telegram ulanmagan", show: () => true, test: (person) => person.active && person.telegram !== "linked" },
  { id: 2, name: "Jamoasi yo'q", show: (can) => can.reports, test: (person) => person.active && person.teamId === null },
  { id: 3, name: "Stavkasi yo'q", show: (can) => can.rates, test: (person) => person.active && person.rate === null },
  { id: 4, name: "Hisobotda yo'q", show: () => true, test: (person) => person.active && !person.inReports },
  { id: 5, name: "Ishlamaydi", show: (can) => can.reports, test: (person) => !person.active },
];

interface PeopleListProps {
  data: PeopleData;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  onOpen: (id: number) => void;
}

function PeopleList({ data, filters, onFilters, onOpen }: PeopleListProps) {
  const { text, teamId, state } = filters;
  const states = STATES.filter((item) => item.show(data.can));
  const matches = STATES.find((item) => item.id === state)?.test ?? ((person: PersonRow) => person.active);
  const wanted = text.trim().toLowerCase();
  const shown = data.people.filter((person) => matches(person)
    && (teamId === null || person.teamId === teamId)
    && person.name.toLowerCase().includes(wanted));
  const teamName = new Map(data.teams.map((team) => [team.id, team.name]));

  return (
    <>
      <div className="filters">
        <label className="field">
          <span>Ism bo'yicha qidirish</span>
          <input type="search" autoComplete="off" value={text} onChange={(event) => onFilters({ ...filters, text: event.target.value })} />
        </label>
        <div className={data.teams.length > 1 ? "filters filters--pair" : "filters"}>
          {data.teams.length > 1 && <Select label="Jamoa" all="Barchasi" options={data.teams} value={teamId} onChange={(id) => onFilters({ ...filters, teamId: id })} />}
          <Select label="Holat" all="Ishlayotganlar" options={states} value={state} onChange={(id) => onFilters({ ...filters, state: id })} />
        </div>
      </div>
      <p className="muted small" role="status">{shown.length} kishi</p>
      {shown.length === 0 ? <p className="card notice">Bunday xodim topilmadi.</p> : (
        <ul className="card list">
          {shown.map((person) => (
            <li key={person.id}>
              <button type="button" className="row" onClick={() => onOpen(person.id)}>
                <span className="row__text">
                  <span className="row__label">{person.name}</span>
                  <span className="row__hint">{[ROLE_NAMES[person.role], person.teamId !== null && teamName.get(person.teamId)].filter(Boolean).join(", ")}</span>
                  {person.rate !== null && <span className="row__hint">Stavka {formatNumber(person.rate)} so'm</span>}
                  {person.active && person.telegram !== "linked" && <span className="tag">{person.telegram === "issued" ? "Kodni hali kiritmagan" : "Telegram ulanmagan"}</span>}
                </span>
                <Chevron />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// --- Teams ---

function Teams({ data, onChanged }: { data: PeopleData; onChanged: () => Promise<void> }) {
  const isOwner = useOwner();
  return (
    <>
      {!isOwner && <p className="muted small">Yangi jamoa ochish uchun xodimga «Jamoa rahbari» rolini bering, jamoa o'zi yaratiladi.</p>}
      {data.teams.length === 0 ? <p className="card notice">Hali jamoa yo'q.</p> : (
        <ul className="card list">
          {data.teams.map((team) => <TeamItem key={team.id} team={team} people={data.people} onChanged={onChanged} />)}
        </ul>
      )}
      {isOwner && (
        <section className="block">
          <h2>Yangi jamoa</h2>
          {/* A fresh form after each team. */}
          <div className="card form"><TeamForm key={data.teams.length} team={null} people={data.people} onChanged={onChanged} /></div>
        </section>
      )}
    </>
  );
}

function TeamItem({ team, people, onChanged }: { team: TeamRow; people: PersonRow[]; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { busy, error, save } = useSave(onChanged);
  const isOwner = useOwner();
  const lead = people.find((person) => person.id === team.leadId && person.role === "TEAMLEAD");
  const members = people.filter((person) => person.teamId === team.id && person.active);
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="row__text">
          <span className="row__label">{team.name}</span>
          <span className="row__hint">{members.length} kishi{lead && `, rahbar: ${lead.name}`}</span>
          {!lead && <span className="tag">Rahbari yo'q</span>}
        </span>
      </button>
      {open && (
        <div className="editor">
          {isOwner && <TeamForm team={team} people={people} onChanged={onChanged} onSaved={() => setOpen(false)} />}
          {!isOwner && members.length > 0 && <p className="muted small">{members.map((person) => person.name).join(", ")}</p>}
          <Confirm
            label="Jamoani o'chirish"
            question="Jamoa butunlay o'chadi. A'zolari ishda qoladi, faqat jamoasiz."
            yes="Ha, o'chirish"
            busy={busy}
            onYes={() => void save("/people/teams/remove", { id: team.id })}
          />
          {error && <p className="notice--error small" role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
}

// --- Administrators ---

function Admins({ data, onChanged }: { data: PeopleData; onChanged: () => Promise<void> }) {
  const isOwner = useOwner();
  return (
    <>
      {!isOwner && (
        <div className="card notice">
          <p>Siz oddiy administratorsiz. Telegram ID raqamingiz: <strong>{data.you}</strong></p>
          <p className="muted small">Xodim qo'shish, ma'lumotlarni tahrirlash va «Davomat jadvali» bo'limi faqat bosh administratorda ochiladi. Buning uchun shu raqamni Railway sozlamalarida SUPERADMIN_TELEGRAM_IDS ga yozing.</p>
        </div>
      )}
      <ul className="card list">
        {data.admins.map((admin) => <AdminItem key={admin.telegramUserId} admin={admin} onChanged={onChanged} />)}
      </ul>
      <NewAdmin people={data.people} onChanged={onChanged} />
    </>
  );
}

function AdminItem({ admin, onChanged }: { admin: AdminRow; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { busy, error, save } = useSave(onChanged);
  const text = (
    <span className="row__text">
      <span className="row__label">{admin.name ?? `ID ${admin.telegramUserId}`}</span>
      <span className="row__hint">
        {[admin.name && `ID ${admin.telegramUserId}`, admin.owner && "bosh administrator", admin.addedBy && `qo'shgan: ${admin.addedBy}`].filter(Boolean).join(", ")}
      </span>
    </span>
  );
  if (admin.owner) return <li className="row">{text}</li>;
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>{text}</button>
      {open && (
        <div className="editor">
          <Confirm
            label="Administratorlikdan olish"
            question="Boshqaruv huquqi darhol yo'qoladi. Xodim sifatidagi roli o'zgarmaydi."
            yes="Ha, olish"
            busy={busy}
            onYes={() => void save("/people/admins/remove", { telegramUserId: admin.telegramUserId })}
          />
          {error && <p className="notice--error small" role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
}

function NewAdmin({ people, onChanged }: { people: PersonRow[]; onChanged: () => Promise<void> }) {
  const [managerId, setManagerId] = useState<number | null>(null);
  const [digits, setDigits] = useState("");
  const { busy, error, save } = useSave(onChanged);
  const ready = managerId !== null || digits.length >= 5;
  return (
    <section className="block">
      <h2>Administrator qo'shish</h2>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void save("/people/admins", managerId === null ? { telegramUserId: digits } : { managerId }).then((saved) => {
            if (!saved) return;
            setManagerId(null);
            setDigits("");
          });
        }}
      >
        <Select label="Xodim" all="Ro'yxatda yo'q" options={people.filter((person) => person.active && person.telegram === "linked")} value={managerId} onChange={setManagerId} />
        {managerId === null && (
          <label className="field">
            <span>Yoki Telegram ID raqami</span>
            <input type="text" inputMode="numeric" autoComplete="off" value={digits} onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 16))} />
          </label>
        )}
        <p className="muted small">Administrator hamma raqamlarni ko'radi, rollar, stavkalar va Feniksni boshqaradi.</p>
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={!ready || busy}>{busy ? "Saqlanmoqda…" : "Qo'shish"}</button>
      </form>
    </section>
  );
}
