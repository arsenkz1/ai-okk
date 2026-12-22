import { useState } from "react";
import { Digits, Select } from "./parts";
import type { TeamRow } from "./People";
import { ScreenHeader } from "./ScreenHeader";
import { useSave } from "./useSave";

interface NewPersonProps {
  teams: TeamRow[];
  onBack: () => void;
  onChanged: () => Promise<void>;
  onAdded: (id: number) => void;
}

/** Somebody OnlinePBX does not list; everybody else arrives with the daily sync. */
export function NewPerson({ teams, onBack, onChanged, onAdded }: NewPersonProps) {
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState<number | null>(null);
  const [amoId, setAmoId] = useState("");
  const [extension, setExtension] = useState("");
  const { busy, error, save } = useSave(onChanged);
  return (
    <main className="screen">
      <ScreenHeader title="Yangi xodim" note="OnlinePBX dagi xodimlar har kuni o'zi qo'shiladi" onBack={onBack} />
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void save<{ id: number }>("/people/create", {
            name: name.trim(), teamId, amoUserId: amoId === "" ? null : Number(amoId), internalNumber: extension || null,
          }).then((answer) => answer && onAdded(answer.id));
        }}
      >
        <label className="field">
          <span>Ism</span>
          <input type="text" autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <Select label="Jamoa" all="Jamoasiz" options={teams} value={teamId} onChange={setTeamId} />
        <Digits label="amoCRM ID (ixtiyoriy)" value={amoId} maxLength={10} onChange={setAmoId} hint="Bitimlar va tushum shu raqam bo'yicha hisoblanadi." />
        <Digits label="Ichki raqam, OnlinePBX (ixtiyoriy)" value={extension} maxLength={10} onChange={setExtension} hint="Qo'ng'iroqlar xodimga shu raqam bo'yicha yoziladi." />
        <p className="muted small">Rol, stavka va botga kirish kodini keyingi sahifada berasiz.</p>
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={busy || name.trim() === ""}>{busy ? "Saqlanmoqda…" : "Qo'shish"}</button>
      </form>
    </main>
  );
}
