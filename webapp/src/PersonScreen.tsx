import { useState } from "react";
import { Amount, Confirm, Digits, Select, useOwner } from "./parts";
import { ROLE_NAMES, type PeopleData, type PersonRole, type PersonRow } from "./People";
import { ScreenHeader } from "./ScreenHeader";
import { useSave } from "./useSave";

/** The fields that were touched; the rest follows the server. */
interface Draft {
  role?: PersonRole;
  teamId?: number | null;
  rate?: string;
  inReports?: boolean;
  // The owner only.
  name?: string;
  amoId?: string;
  extension?: string;
  active?: boolean;
  synced?: boolean;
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
  const isOwner = useOwner();

  const edit = (fields: Draft): void => {
    setSaved(false);
    setDraft({ ...draft, ...fields });
  };

  const role = draft.role ?? person.role;
  const teamId = draft.teamId === undefined ? person.teamId : draft.teamId;
  const rate = draft.rate ?? (person.rate === null ? "" : String(person.rate));
  const inReports = draft.inReports ?? person.inReports;
  const ownTeam = teams.find((team) => team.leadId === person.id);

  const name = draft.name ?? person.name;
  const amoId = draft.amoId ?? String(person.amoUserId ?? "");
  const extension = draft.extension ?? person.internalNumber ?? "";
  const active = draft.active ?? person.active;
  // What was set by hand must not be undone by the next sync.
  const byHand = {
    ...(name.trim() !== person.name && { name: name.trim() }),
    ...(extension !== (person.internalNumber ?? "") && { internalNumber: extension || null }),
    ...(active !== person.active && { active }),
  };
  const isByHand = Object.keys(byHand).length > 0;
  const synced = !isByHand && (draft.synced ?? !person.syncLocked);

  const changes = {
    ...byHand,
    ...(amoId !== String(person.amoUserId ?? "") && { amoUserId: amoId === "" ? null : Number(amoId) }),
    ...(!isByHand && synced === person.syncLocked && { syncLocked: !synced }),
    ...(role !== person.role && { role }),
    // A team lead goes with their own team.
    ...(role !== "TEAMLEAD" && teamId !== person.teamId && { teamId }),
    ...(Number(rate) !== (person.rate ?? 0) && { rate: rate === "" && isOwner ? null : Number(rate) }),
    ...(inReports !== person.inReports && { inReports }),
  };
  const ready = Object.keys(changes).length > 0 && changes.rate !== 0 && name.trim() !== "";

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
        {!isOwner && person.amoUserId !== null && <div className="pair"><dt>amoCRM ID</dt><dd>{person.amoUserId}</dd></div>}
      </dl>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {isOwner && (
          <label className="field">
            <span>Ism</span>
            <input type="text" autoComplete="off" maxLength={120} value={name} onChange={(event) => edit({ name: event.target.value })} />
          </label>
        )}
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
        {isOwner && (
          <>
            <Digits label="amoCRM ID" value={amoId} maxLength={10} onChange={(digits) => edit({ amoId: digits })} hint="Bitimlar va tushum shu raqam bo'yicha hisoblanadi." />
            {active && <Digits label="Ichki raqam (OnlinePBX)" value={extension} maxLength={10} onChange={(digits) => edit({ extension: digits })} hint="Qo'ng'iroqlar xodimga shu raqam bo'yicha yoziladi." />}
          </>
        )}
        {can.reports && (
          <label className="check">
            <input type="checkbox" checked={inReports} onChange={() => edit({ inReports: !inReports })} />
            <span>
              <b>Hisobot va reytingda ko'rinsin</b>
              <span className="muted small">Sotuvchi bo'lmagan hisoblar uchun o'chiring.</span>
            </span>
          </label>
        )}
        {isOwner && (
          <>
            <label className="check">
              <input type="checkbox" checked={active} onChange={() => edit({ active: !active, extension: undefined })} />
              <span>
                <b>Ishlaydi</b>
                <span className="muted small">O'chirilsa, bot va ilovaga kira olmaydi, ichki raqami bo'shaydi. Tarixi saqlanadi.</span>
              </span>
            </label>
            {person.amoUserId !== null && (
              <label className="check">
                <input type="checkbox" checked={synced} disabled={isByHand} onChange={() => edit({ synced: !synced })} />
                <span>
                  <b>OnlinePBX yangilab tursin</b>
                  <span className="muted small">Har kuni ism, ichki raqam va holat OnlinePBX dan olinadi. Ularni qo'lda o'zgartirsangiz, bu o'chadi.</span>
                </span>
              </label>
            )}
          </>
        )}
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <div role="status">{saved && <p className="small">Saqlandi.</p>}</div>
        <button type="submit" className="button" disabled={!ready || busy}>{busy ? "Saqlanmoqda…" : "Saqlash"}</button>
      </form>
      {can.manage && person.active && <AccessCode person={person} onChanged={onChanged} />}
      {isOwner && <RemovePerson person={person} onChanged={onChanged} onRemoved={onBack} />}
    </main>
  );
}

function RemovePerson({ person, onChanged, onRemoved }: { person: PersonRow; onChanged: () => Promise<void>; onRemoved: () => void }) {
  const { busy, error, save } = useSave(onChanged);
  return (
    <section className="block">
      <Confirm
        label="Xodimni o'chirish"
        question={person.amoUserId === null || person.syncLocked
          ? "Faqat xato qo'shilgan xodim uchun: tarixi bo'lsa, o'chmaydi. Ishdan ketgan bo'lsa, «Ishlaydi» belgisini oling."
          : "Faqat xato qo'shilgan xodim uchun: tarixi bo'lsa, o'chmaydi. OnlinePBX da qolgan bo'lsa, ertaga yana paydo bo'ladi."}
        yes="Ha, o'chirish"
        busy={busy}
        onYes={() => void save("/people/remove", { id: person.id }).then((removed) => removed && onRemoved())}
      />
      {error && <p className="notice--error small" role="alert">{error}</p>}
    </section>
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
            ? "Xodim botdan chiqariladi. Qayta kirish uchun yangi kodni yoki o'z telefon raqamini yuboradi."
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
