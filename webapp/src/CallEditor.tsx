import { useState } from "react";
import type { CallReview } from "./Calls";
import { formatDateTime } from "./format";
import { Confirm, Digits, Select } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useSave } from "./useSave";

interface CallEditorProps {
  call: CallReview;
  managers: Array<{ id: number; name: string }>;
  onBack: () => void;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
}

const SCORES = Array.from({ length: 10 }, (_, index) => index + 1);

/** One item per line, empty lines dropped. */
const toLines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** The owner's corrections; only what differs is sent. */
export function CallEditor({ call, managers, onBack, onSaved, onDeleted }: CallEditorProps) {
  const [managerId, setManagerId] = useState(call.managerId);
  const [deal, setDeal] = useState(call.dealId === null ? "" : String(call.dealId));
  const [scores, setScores] = useState(() => new Map(call.criteria.map(({ key, score }) => [key, score])));
  const [texts, setTexts] = useState({
    summary: call.summary ?? "",
    advice: call.advice.join("\n"),
    strengths: call.strengths.join("\n"),
    weaknesses: call.weaknesses.join("\n"),
  });
  const saving = useSave(onSaved);
  const removing = useSave(onDeleted);
  const busy = saving.busy || removing.busy;
  const total = [...scores.values()].reduce((sum, score) => sum + score, 0);
  // A person who left is not on the list, yet the call is theirs.
  const people = call.managerId === null || managers.some((manager) => manager.id === call.managerId)
    ? managers
    : [{ id: call.managerId, name: call.manager ?? "Noma'lum" }, ...managers];

  const list = (field: "advice" | "strengths" | "weaknesses"): string[] | undefined => {
    const lines = toLines(texts[field]);
    return lines.join("\n") === call[field].join("\n") ? undefined : lines;
  };
  const dealId = deal === "" ? null : Number(deal);
  const changes = JSON.parse(JSON.stringify({
    managerId: managerId === null || managerId === call.managerId ? undefined : managerId,
    dealId: dealId === call.dealId ? undefined : dealId,
    criteria: call.criteria.some(({ key, score }) => scores.get(key) !== score) ? Object.fromEntries(scores) : undefined,
    summary: texts.summary.trim() === (call.summary ?? "") ? undefined : texts.summary.trim(),
    advice: list("advice"),
    strengths: list("strengths"),
    weaknesses: list("weaknesses"),
  })) as object;

  const area = (field: keyof typeof texts, label: string, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      <textarea className="textarea--tall" rows={4} value={texts[field]} onChange={(event) => setTexts({ ...texts, [field]: event.target.value })} />
      {hint && <small className="muted small">{hint}</small>}
    </label>
  );

  return (
    <main className="screen">
      <ScreenHeader title="Tahlilni tahrirlash" note={formatDateTime(call.startedAt)} onBack={onBack} />
      <form
        className="block"
        onSubmit={(event) => {
          event.preventDefault();
          void saving.save("/calls/update", { id: call.id, ...changes }).then((saved) => saved && onBack());
        }}
      >
        <div className="card form">
          <Select label="Menejer" all="Tanlanmagan" options={people} value={managerId} onChange={(id) => id !== null && setManagerId(id)} />
          <Digits label="Bitim raqami (amoCRM)" value={deal} maxLength={10} onChange={setDeal} hint="Bo'sh qoldirsangiz, suhbat bitimsiz bo'ladi." />
        </div>
        {call.criteria.length > 0 && (
          <fieldset className="card form scores">
            <legend>Mezonlar, 1 dan 10 gacha</legend>
            {call.criteria.map(({ key, label }) => (
              <label key={key}>
                <span>{label}</span>
                <select value={scores.get(key)} onChange={(event) => setScores(new Map(scores).set(key, Number(event.target.value)))}>
                  {SCORES.map((score) => <option key={score} value={score}>{score}</option>)}
                </select>
              </label>
            ))}
            <p role="status">Umumiy ball: <b>{total} / 100</b></p>
          </fieldset>
        )}
        <div className="card form">
          {area("summary", "Xulosa")}
          {area("advice", "Keyingi safar shunday qiling", "Har bir maslahat yangi qatorda.")}
          {area("strengths", "Yaxshi chiqqan", "Har biri yangi qatorda.")}
          {area("weaknesses", "Yaxshilash kerak", "Har biri yangi qatorda.")}
        </div>
        <p className="muted small">O'zgarish ilova va hisobotlarda ko'rinadi. amoCRM dagi izoh va Google jadvaldagi qator eskicha qoladi.</p>
        {saving.error && <p className="notice--error small" role="alert">{saving.error}</p>}
        <button type="submit" className="button" disabled={busy || Object.keys(changes).length === 0}>{saving.busy ? "Saqlanmoqda…" : "Saqlash"}</button>
      </form>
      <Confirm
        label="Tahlilni o'chirish"
        question="Tahlil va suhbat matni butunlay o'chadi, ball hisobotlardan chiqadi. Qaytarib bo'lmaydi."
        yes="Ha, o'chirish"
        busy={busy}
        onYes={() => void removing.save("/calls/remove", { id: call.id })}
      />
      {removing.error && <p className="notice--error small" role="alert">{removing.error}</p>}
    </main>
  );
}
