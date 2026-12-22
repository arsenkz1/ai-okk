import { useState } from "react";
import type { Office, TeamMonth } from "./attendance";
import { Confirm } from "./parts";
import { currentPosition } from "./telegram";
import { useSave } from "./useSave";

interface AttendanceSettingsProps {
  offices: Office[];
  settings: TeamMonth["settings"];
  onChanged: () => Promise<void>;
}

export function AttendanceSettings({ offices, settings, onChanged }: AttendanceSettingsProps) {
  return (
    <>
      <section className="block">
        <h2>Ofislar</h2>
        {offices.length > 0 && (
          <ul className="card list">
            {offices.map((office) => <OfficeRow key={office.id} office={office} onChanged={onChanged} />)}
          </ul>
        )}
        <OfficeForm onChanged={onChanged} />
      </section>
      <Rules settings={settings} onChanged={onChanged} />
    </>
  );
}

function OfficeRow({ office, onChanged }: { office: Office; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { busy, error, save } = useSave(onChanged);
  return (
    <li>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="row__text">
          <span className="row__label">{office.name}</span>
          <span className="row__hint">{office.latitude.toFixed(5)}, {office.longitude.toFixed(5)}, radius {office.radiusMeters} m</span>
        </span>
      </button>
      {open && (
        <div className="editor">
          <OfficeForm office={office} onChanged={onChanged} onSaved={() => setOpen(false)} />
          <Confirm label="Ofisni o'chirish" question="Bu ofisda endi kelganini belgilab bo'lmaydi. Oldingi davomat saqlanadi." yes="Ha, o'chirish" busy={busy} onYes={() => void save("/attendance/offices/remove", { id: office.id })} />
          {error && <p className="notice--error small" role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
}

/** "41.311081, 69.240562", as maps copy it. */
export function parseCoordinates(text: string): { latitude: number; longitude: number } | null {
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [latitude, longitude] = [Number(match[1]), Number(match[2])];
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

interface OfficeFormProps {
  /** Without one it adds a new office. */
  office?: Office;
  onChanged: () => Promise<void>;
  onSaved?: () => void;
}

function OfficeForm({ office, onChanged, onSaved }: OfficeFormProps) {
  const [name, setName] = useState(office?.name ?? "");
  const [place, setPlace] = useState(office ? `${office.latitude}, ${office.longitude}` : "");
  const [radius, setRadius] = useState(String(office?.radiusMeters ?? 200));
  const [locating, setLocating] = useState(false);
  const { busy, error, setError, save } = useSave(onChanged);
  const point = parseCoordinates(place);
  const radiusMeters = Number(radius);
  const ready = name.trim() !== "" && point !== null && radiusMeters >= 30 && radiusMeters <= 5_000;

  async function useHere(): Promise<void> {
    setLocating(true);
    setError(null);
    const position = await currentPosition();
    setLocating(false);
    if (typeof position === "string") {
      setError(position === "denied"
        ? "Joylashuvga ruxsat berilmagan. Koordinatalarni xaritadan nusxalab qo'ying."
        : "Bu qurilmada joylashuvni aniqlab bo'lmadi. Koordinatalarni xaritadan nusxalab qo'ying.");
      return;
    }
    setPlace(`${position.latitude.toFixed(6)}, ${position.longitude.toFixed(6)}`);
  }

  return (
    <form
      className={office ? "form form--plain" : "card form"}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void save(office ? "/attendance/offices/update" : "/attendance/offices", { id: office?.id, name: name.trim(), ...point, radiusMeters }).then((saved) => {
          if (!saved) return;
          onSaved?.();
          if (office) return;
          setName("");
          setPlace("");
        });
      }}
    >
      <label className="field">
        <span>Ofis nomi</span>
        <input type="text" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        <span>Koordinatalar</span>
        <input type="text" autoComplete="off" placeholder="41.311081, 69.240562" value={place} aria-invalid={place !== "" && !point} onChange={(event) => setPlace(event.target.value)} />
      </label>
      <button type="button" className="button button--quiet" disabled={locating} onClick={() => void useHere()}>
        {locating ? "Aniqlanmoqda…" : "Hozir turgan joyim"}
      </button>
      <label className="field">
        <span>Radius, metr (30–5000)</span>
        <input type="text" inputMode="numeric" value={radius} onChange={(event) => setRadius(event.target.value.replace(/\D/g, "").slice(0, 4))} />
      </label>
      {error && <p className="notice--error small" role="alert">{error}</p>}
      <button type="submit" className="button" disabled={!ready || busy}>{busy ? "Saqlanmoqda…" : office ? "Saqlash" : "Ofis qo'shish"}</button>
    </form>
  );
}

function Rules({ settings, onChanged }: { settings: TeamMonth["settings"]; onChanged: () => Promise<void> }) {
  const [grace, setGrace] = useState(String(settings.graceMinutes));
  const [liveOnly, setLiveOnly] = useState(settings.liveOnly);
  const { busy, error, save } = useSave(onChanged);
  const graceMinutes = Number(grace);
  const valid = grace !== "" && graceMinutes <= 120;
  const changed = graceMinutes !== settings.graceMinutes || liveOnly !== settings.liveOnly;
  return (
    <section className="block">
      <h2>Qoidalar</h2>
      <form
        className="card form"
        onSubmit={(event) => {
          event.preventDefault();
          void save("/attendance/settings", { graceMinutes, liveOnly });
        }}
      >
        <label className="field">
          <span>Necha daqiqa kutiladi (0–120)</span>
          <input type="text" inputMode="numeric" value={grace} aria-invalid={!valid} onChange={(event) => setGrace(event.target.value.replace(/\D/g, "").slice(0, 3))} />
        </label>
        <p className="muted small">Shundan keyin kelgan kechikkan hisoblanadi. Joylashuv yubormaganga bot bir marta eslatadi.</p>
        <label className="check">
          <input type="checkbox" checked={liveOnly} onChange={() => setLiveOnly(!liveOnly)} />
          <span>
            <b>Faqat jonli joylashuv</b>
            <span className="muted small">Oddiy joylashuvni xaritadan ham tanlab yuborish mumkin. Yoqilsa, bot uni qabul qilmaydi, ilovadagi «Keldim» esa ishlayveradi.</span>
          </span>
        </label>
        {error && <p className="notice--error small" role="alert">{error}</p>}
        <button type="submit" className="button" disabled={!valid || !changed || busy}>{busy ? "Saqlanmoqda…" : "Saqlash"}</button>
      </form>
    </section>
  );
}
