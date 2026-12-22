import { useState } from "react";
import { Amount, Confirm, Select } from "./parts";
import { ROLE_NAMES, type PeopleData, type PersonRole, type PersonRow } from "./People";
import { ScreenHeader } from "./ScreenHeader";
import { useSave } from "./useSave";

/** The fields that were touched; the rest follows the server. */
interface Draft {
  role?: PersonRole;
  teamId?: number | null;
  rate?: string;
  inReports?: boolean;
}

const TELEGRAM: Record<PersonRow["telegram"], string> = { linked: "Ulangan", issued: "Kodni hali kiritmagan", none: "Ulanmagan" };

interface PersonScreenProps {
  person: PersonRow;
  data: PeopleData;
  onBack: () => void;
  onChanged: () => Promise<void>;
}

export function PersonScreen({ person, data, onBack, onChanged }: PersonScreenProps) {
  const { can, teams } = data;
  const [draft, setDraft] = useState<Draft>({});
  const [saved, setSaved] = useState(false);
  const { busy, error, save } = useSave(onChanged);

  const edit = (fields: Draft): void => {
    setSaved(false);
    setDraft({ ...draft, ...fields });
  };

  const role = draft.role ?? person.role;
  const teamId = draft.teamId === undefined ? person.teamId : draft.teamId;
  const rate = draft.rate ?? (person.rate === null ? "" : String(person.rate));
  const inReports = draft.inReports ?? person.inReports;
  const ownTeam = teams.find((team) => team.leadId === person.id);

  const changes = {
    ...(role !== person.role && { role }),
    // A team lead goes with their own team.
    ...(role !== "TEAMLEAD" && teamId !== person.teamId && { teamId }),
    ...(Number(rate) !== (person.rate ?? 0) && { rate: Number(rate) }),
    ...(inReports !== person.inReports && { inReports }),
  };
  const ready = Object.keys(changes).length > 0 && changes.rate !== 0;

  async function submit(): Promise<void> {
    if (!(await save("/people/update", { id: person.id, ...changes }))) return;
    setDraft({});
    setSaved(true);
  }

  return (
    <main className="screen">
      <ScreenHeader title={person.name} note={person.active ? ROLE_NAMES[person.role] : `${ROLE_NAMES[person.role]}, ishlamaydi`} onBack={onBack} />
      <dl className="card pairs totals">
        <div className="pair"><dt>Telegram</dt><dd>{TELEGRAM[person.telegram]}</dd></div>
        {!can.manage && <div className="pair"><dt>Jamoa</dt><dd>{teams.find((team) => team.id === person.teamId)?.name ?? "yo'q"}</dd></div>}
        {person.amoUserId !== null && <div className="pair"><dt>amoCRM ID</dt><dd>{person.amoUserId}</dd></div>}
      </dl>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {can.manage && (
          <>
            <label className="field">
              <span>Rol</span>
              <select value={role} onChange={(event) => edit({ role: event.target.value as PersonRole })}>
                {(Object.keys(ROLE_NAMES) as PersonRole[]).map((item) => <option key={item} value={item}>{ROLE_NAMES[item]}</option>)}
              </select>
            </label>
            {role === "ROP" && person.role !== "ROP" && <p className="muted small">ROP butun kompaniya raqamlarini ko'radi, rejalar va Feniksni boshqaradi.</p>}
            {role === "TEAMLEAD"
              ? <p className="muted small">{ownTeam ? `Jamoasi: ${ownTeam.name}` : "Saqlanganda uning nomida yangi jamoa ochiladi."}</p>
              : <Select label="Jamoa" all="Jamoasiz" options={teams} value={teamId} onChange={(id) => edit({ teamId: id })} />}
          </>
        )}
        {can.rates && <Amount label="Oylik stavka, so'm" value={rate} onChange={(digits) => edit({ rate: digits })} maxLength={11} />}
        {can.reports && (
          <label className="check">
            <input type="checkbox" checked={inReports} onChange={() => edit({ inReports: !inReports })} />
            <span>
              <b>Hisobot va reytingda ko'rinsin</b>
              <span className="muted small">Sotuvchi bo'lmagan hisoblar uchun o'chiring.</span>
            </span>
          </label>
        )}
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <div role="status">{saved && <p className="small">Saqlandi.</p>}</div>
        <button type="submit" className="button" disabled={!ready || busy}>{busy ? "Saqlanmoqda…" : "Saqlash"}</button>
      </form>
      {can.manage && person.active && person.amoUserId !== null && <AccessCode person={person} onChanged={onChanged} />}
    </main>
  );
}

function AccessCode({ person, onChanged }: { person: PersonRow; onChanged: () => Promise<void> }) {
  const [code, setCode] = useState<string | null>(null);
  const { busy, error, save } = useSave(onChanged);
  return (
    <section className="block">
      <h2>Botga kirish kodi</h2>
      <div className="card notice">
        <div role="status">
          {code && (
            <>
              <p className="code">{code}</p>
              <p className="muted small">Kodni xodimga yuboring, u kodni botga yozadi. Bu yerda kod qayta ko'rsatilmaydi.</p>
            </>
          )}
        </div>
        <Confirm
          label="Yangi kod berish"
          question={person.telegram === "linked"
            ? "Xodim botdan chiqariladi va yangi kodni kiritmaguncha undan foydalana olmaydi."
            : "Oldin berilgan kod ishlamay qoladi."}
          yes="Ha, yangi kod"
          busy={busy}
          onYes={() => void save<{ code: string }>("/people/code", { id: person.id }).then((answer) => answer && setCode(answer.code))}
        />
        {error && <p className="notice--error small" role="alert">{error}</p>}
      </div>
    </section>
  );
}
