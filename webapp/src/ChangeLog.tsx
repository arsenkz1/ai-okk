import { useState } from "react";
import { formatDateTime, formatNumber } from "./format";
import { ErrorCard, LoadingCard } from "./parts";
import { ROLE_NAMES, type PersonRole } from "./People";
import { useApi } from "./useApi";

/** Mirrors `LoggedChange` in src/services/adminChanges.ts. */
interface Change {
  id: number;
  at: string;
  by: string;
  source: string;
  action: string;
  target: string | null;
  before: string | null;
  after: string | null;
}

const PAGE = 50;
const MOST = 500;

const roleName = (value: string): string => ROLE_NAMES[value as PersonRole] ?? value;
const money = (value: string): string => `${formatNumber(Number(value))} so'm`;
const onOff = (value: string): string => (value === "on" ? "yoqilgan" : "to'xtatilgan");
const capName = (value: string): string => (value === "off" ? "limitsiz" : value);
const rules = (value: string): string => `${parseInt(value, 10)} daqiqa${value.endsWith("+live") ? ", faqat jonli joylashuv" : ""}`;
const same = (value: string): string => value;

/** "before → after" with a word for each value. */
const step = (change: Change, word: (value: string) => string, nothing: string): string => (
  `${change.before === null ? nothing : word(change.before)} → ${change.after === null ? nothing : word(change.after)}`
);

const TEXTS: Record<string, (change: Change) => string> = {
  role: (change) => `Rol: ${step(change, roleName, "yo'q")}`,
  team: (change) => `Jamoa: ${step(change, same, "jamoasiz")}`,
  rate: (change) => `Stavka: ${step(change, money, "yo'q")}`,
  reports: (change) => (change.after === "yes" ? "Hisobotga qaytarildi" : "Hisobotdan chiqarildi"),
  code: () => "Yangi kirish kodi berildi",
  team_created: () => "Jamoa ochildi",
  team_deleted: () => "Jamoa o'chirildi",
  admin_added: () => "Administrator qilindi",
  admin_removed: () => "Administratorlikdan olindi",
  person_added: () => "Xodim qo'shildi",
  person_deleted: () => "Xodim o'chirildi",
  name: (change) => `Ism: ${step(change, same, "yo'q")}`,
  amo_id: (change) => `amoCRM ID: ${step(change, same, "yo'q")}`,
  extension: (change) => `Ichki raqam: ${step(change, same, "yo'q")}`,
  active: (change) => (change.after === "yes" ? "Ishga qaytarildi" : "Ishlamaydi deb belgilandi"),
  sync: (change) => (change.after === "yes" ? "OnlinePBX yana yangilab turadi" : "Endi qo'lda yuritiladi, OnlinePBX yangilamaydi"),
  team_name: (change) => `Nomi: ${step(change, same, "yo'q")}`,
  team_lead: (change) => `Rahbar: ${step(change, same, "yo'q")}`,
  plan: (change) => `Reja: ${step(change, money, "yo'q")}`,
  call_edited: (change) => (change.after === null ? "Suhbat tahlili o'zgartirildi" : `Suhbat bali: ${step(change, same, "yo'q")}`),
  call_deleted: () => "Suhbat tahlili o'chirildi",
  office_added: () => "Ofis qo'shildi",
  office_changed: () => "Ofis ma'lumoti o'zgartirildi",
  office_removed: () => "Ofis o'chirildi",
  schedule: (change) => `Ish jadvali o'zgartirildi, ${change.after} dan boshlab`,
  attendance_rules: (change) => `Kutish vaqti: ${step(change, rules, "")}`,
  sheet_link: (change) => `Davomat jadvalidagi xodim: ${step(change, same, "bog'lanmagan")}`,
  phoenix: (change) => `Ko'chirish: ${step(change, onOff, "")}`,
  phoenix_limit: (change) => `Kunlik limit: ${step(change, capName, "")}`,
  phoenix_sweep: (change) => `Birdaniga ko'chirildi: ${change.after} ta bitim`,
};

export function ChangeLog() {
  const [limit, setLimit] = useState(PAGE);
  const { state, retry } = useApi<{ changes: Change[]; hasMore: boolean }>(`/people/log?limit=${limit}`);
  if (state.status === "error") return <ErrorCard code={state.code} onRetry={retry} />;
  if (state.status === "loading") return <LoadingCard />;
  const { changes, hasMore } = state.data;
  if (changes.length === 0) return <p className="card notice">Hali o'zgarishlar yo'q. Xodimlar, jamoalar, rejalar, suhbatlar, davomat va Feniksdagi o'zgarishlar shu yerda ko'rinadi.</p>;
  return (
    <>
      <ul className="card list">
        {changes.map((change) => (
          <li key={change.id} className="row">
            <span className="row__text">
              <span className="row__label">{change.target ?? "Feniks"}</span>
              <span>{TEXTS[change.action]?.(change) ?? change.action}</span>
              <span className="row__hint">{change.by}, {formatDateTime(change.at)}{change.source === "bot" && ", bot orqali"}</span>
            </span>
          </li>
        ))}
      </ul>
      {hasMore && limit < MOST && (
        <button type="button" className="button button--quiet" onClick={() => setLimit(Math.min(MOST, limit + PAGE))}>Yana ko'rsatish</button>
      )}
    </>
  );
}
