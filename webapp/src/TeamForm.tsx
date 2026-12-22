import { useState } from "react";
import { Select } from "./parts";
import type { PersonRow, TeamRow } from "./People";
import { useSave } from "./useSave";

interface TeamFormProps {
  /** Null opens a new team. */
  team: TeamRow | null;
  people: PersonRow[];
  onChanged: () => Promise<void>;
  onSaved?: () => void;
}

/** Name, lead and members of a team, saved together. */
export function TeamForm({ team, people, onChanged, onSaved }: TeamFormProps) {
  const active = people.filter((person) => person.active);
  const currentLead = active.find((person) => person.id === team?.leadId && person.role === "TEAMLEAD")?.id ?? null;
  const [name, setName] = useState(team?.name ?? "");
  const [leadId, setLeadId] = useState(currentLead);
  const [memberIds, setMemberIds] = useState(() => active.filter((person) => team && person.teamId === team.id).map((person) => person.id));
  const { busy, error, save } = useSave(onChanged);

  const members = active.filter((person) => memberIds.includes(person.id) && person.id !== leadId);
  // Another team's lead would start seeing this team too.
  const candidates = active.filter((person) => !memberIds.includes(person.id) && person.id !== leadId && person.role !== "TEAMLEAD");
  const replaced = currentLead !== null && currentLead !== leadId ? active.find((person) => person.id === currentLead) : undefined;
  const otherTeam = leadId !== null && leadId !== currentLead && active.find((person) => person.id === leadId)?.role === "TEAMLEAD";

  return (
    <form
      className="form form--plain"
      onSubmit={(event) => {
        event.preventDefault();
        void save("/people/teams/save", { id: team?.id ?? null, name: name.trim(), leadId, memberIds }).then((saved) => saved && onSaved?.());
      }}
    >
      <label className="field">
        <span>Jamoa nomi</span>
        <input type="text" autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <Select label="Rahbar" all="Rahbarsiz" options={active.filter((person) => person.role !== "ROP")} value={leadId} onChange={setLeadId} />
      {replaced && <p className="muted small">{replaced.name} jamoada oddiy menejer bo'lib qoladi.</p>}
      {otherTeam && <p className="muted small">U boshqa jamoani boshqaradi: o'sha jamoa rahbarsiz qoladi.</p>}
      <Select label="A'zo qo'shish" all="Xodimni tanlang" options={candidates} value={null} onChange={(id) => id !== null && setMemberIds([...memberIds, id])} />
      {members.length > 0 && (
        <ul className="members" aria-label="Jamoa a'zolari">
          {members.map((person) => (
            <li key={person.id}>
              <span>{person.name}</span>
              <button type="button" className="link" aria-label={`${person.name}: jamoadan olish`} onClick={() => setMemberIds(memberIds.filter((id) => id !== person.id))}>Olish</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="notice--error small" role="alert">{error}</p>}
      <button type="submit" className="button" disabled={busy || name.trim() === ""}>{busy ? "Saqlanmoqda…" : team ? "Saqlash" : "Jamoa ochish"}</button>
    </form>
  );
}
