import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppScreen, Period, Profile, Revenue, Role, Summary } from "./api";
import { CheckIn } from "./CheckIn";
import { formatMoney, formatNumber, monthName, talkTimeParts } from "./format";
import { SectionIcon } from "./icons";
import { Chips, ErrorCard, PERIODS } from "./parts";
import logo from "./qadam-logo.webp";
import { useApi, type Loadable } from "./useApi";

const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  rop: "ROP",
  teamlead: "Jamoa rahbari",
  manager: "Menejer",
};

const SCOPE_TITLES: Record<Summary["scope"], string> = {
  own: "Natijalarim",
  team: "Jamoa",
  company: "Kompaniya",
};

const SECTION_HINTS: Record<string, string> = {
  reports: "Davrlar, xatolar, bitim",
  ai: "Qo'ng'iroqlar bo'yicha maslahat",
  team: "Reyting, xatolar, menejerlar",
  company: "Jamoalar, reyting, rejalar",
  phoenix: "Harakatsiz bitimlarni ko'chirish",
  users: "Rollar, jamoalar, kirish kodlari",
  sync: "OnlinePBX ma'lumotlari",
};

const SCREEN_CARDS: Record<AppScreen, Card> = {
  calls: { id: "calls", icon: "calls", label: "Qo'ng'iroqlar", hint: "Ball va har birining tahlili" },
  attendance: { id: "attendance", icon: "attendance", label: "Mening davomatim", hint: "Kelgan kunlarim va vaqtim" },
  team_attendance: { id: "team_attendance", icon: "attendance", label: "Davomat", hint: "Kim keldi, ish jadvali" },
  salary: { id: "salary", icon: "salary", label: "Maosh", hint: "Oylikni hisoblash" },
};

interface Card {
  id: string;
  icon: string;
  label: string;
  hint?: string;
}

/** The app's own screens first, then what still runs in the chat. */
function cardsFor(profile: Profile): Card[] {
  return [
    ...profile.screens.map((screen) => SCREEN_CARDS[screen]),
    ...profile.sections
      // Attendance has a screen here; the bot's section would repeat it.
      .filter((section) => section.id !== "attendance")
      .map(({ id, label }) => ({ id, icon: id, label, hint: SECTION_HINTS[id] })),
  ];
}

interface HomeProps {
  profile: Profile;
  /** The card that was left, to return the focus to. */
  focusCard: string | null;
  onOpen: (cardId: string) => void;
}

export function Home({ profile, focusCard, onOpen }: HomeProps) {
  const [period, setPeriod] = useState<Period>("day");
  const summary = useApi<Summary>(`/summary?period=${period}`);
  const revenue = useApi<Revenue | null>(`/revenue?period=${period}`);

  // The plan is monthly whatever the period, so it stays put while another
  // period loads. Null until the first answer.
  const lastSummary = useRef<Summary | null>(null);
  if (summary.state.status === "ready") lastSummary.current = summary.state.data;
  const known = lastSummary.current;
  const cards = cardsFor(profile);

  return (
    <main className="screen">
      <header className="mast">
        <div className="mast__who">
          <img className="logo mast__logo" src={logo} alt="Qadam" />
          <div>
            <h1>{profile.name}</h1>
            <p className="mast__note">{[ROLE_LABELS[profile.role], profile.team].filter(Boolean).join(", ")}</p>
          </div>
        </div>
        {known ? <Plan summary={known} /> : summary.state.status === "loading" && <div className="mast__plan mast__wait" />}
      </header>

      {profile.screens.includes("attendance") && <CheckIn />}

      <section className="block" aria-labelledby="results">
        <div className="block__head">
          <h2 id="results">{known ? SCOPE_TITLES[known.scope] : "Natijalar"}</h2>
          <Chips label="Davr" options={PERIODS} value={period} onChange={setPeriod} />
        </div>
        {summary.state.status === "error" ? (
          <ErrorCard
            code={summary.state.code}
            onRetry={() => {
              summary.retry();
              if (revenue.state.status === "error") revenue.retry();
            }}
          />
        ) : (
          <Tiles summary={summary.state} revenue={revenue.state} onRetryRevenue={revenue.retry} />
        )}
      </section>

      {cards.length > 0 ? (
        <nav className="block" aria-labelledby="sections">
          <h2 id="sections">Bo'limlar</h2>
          <ul className="cards">
            {cards.map((card) => (
              <li key={card.id}><HomeCard card={card} focused={card.id === focusCard} onOpen={onOpen} /></li>
            ))}
          </ul>
        </nav>
      ) : (
        <p>Siz uchun bo'limlar hali yo'q. Administratorga murojaat qiling.</p>
      )}

      {summary.state.status === "ready" && summary.state.data.calls.analyzed > 0 && (
        <WeakAreas summary={summary.state.data} />
      )}
    </main>
  );
}

function Plan({ summary: { plan, month, daysLeft } }: { summary: Summary }) {
  if (!plan) return <p className="mast__note mast__plan">{monthName(month)} uchun reja hali belgilanmagan.</p>;
  const left = plan.target - plan.achieved;
  return (
    <div className="mast__plan">
      <p className="mast__note">{monthName(month)} rejasi</p>
      <p className="mast__hero">
        <b>{plan.percent}%</b>
        <span>{left > 0 ? `Qoldi: ${formatMoney(left)} so'm` : "Reja bajarildi"}</span>
      </p>
      <div
        className="progress"
        role="progressbar"
        aria-label="Reja bajarilishi"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(plan.percent, 100)}
        aria-valuetext={`${plan.percent}%`}
      >
        <span style={{ width: `${Math.min(plan.percent, 100)}%` }} />
      </div>
      <p className="mast__note mast__ends">
        <span>{formatMoney(plan.achieved)} / {formatMoney(plan.target)} so'm</span>
        <span>{daysLeft > 1 ? `${daysLeft} kun qoldi` : "Oxirgi kun"}</span>
      </p>
    </div>
  );
}

interface TilesProps {
  summary: Loadable<Summary>;
  revenue: Loadable<Revenue | null>;
  onRetryRevenue: () => void;
}

function Tiles({ summary, revenue, onRetryRevenue }: TilesProps) {
  const calls = summary.status === "ready" ? summary.data.calls : null;
  const volume = calls?.volume;
  const noPbx = "OnlinePBX javob bermadi";
  return (
    <dl className="tiles">
      <Tile
        label="Qo'ng'iroqlar"
        loading={!calls}
        value={volume ? formatNumber(volume.total) : null}
        note={volume ? `${formatNumber(volume.connected)} tasi ulandi` : noPbx}
      />
      <Tile
        label="Suhbat vaqti"
        loading={!calls}
        value={volume ? <TalkTime seconds={volume.talkSeconds} /> : null}
        note={volume ? (volume.connected > 0 ? `O'rtacha ${averageTalk(volume.talkSeconds / volume.connected)}` : "Suhbat bo'lmadi") : noPbx}
      />
      <Tile
        label="O'rtacha ball"
        loading={!calls}
        value={calls?.avgScore != null ? <>{calls.avgScore}<small> / 100</small></> : null}
        note={calls?.analyzed ? `${formatNumber(calls.analyzed)} ta tahlil` : "Tahlil hali yo'q"}
      />
      {revenue.status === "error" ? (
        <Tile
          label="Tushum"
          value={null}
          note={revenue.code === "amo_unavailable" ? "amoCRM javob bermadi" : "Yuklanmadi"}
          action={<button type="button" className="link" onClick={onRetryRevenue}>Qayta urinish</button>}
        />
      ) : (
        <Tile
          label="Tushum, so'm"
          loading={revenue.status === "loading"}
          value={revenue.status === "ready" && revenue.data ? formatMoney(revenue.data.wonAmount) : null}
          note={revenue.status === "ready" && revenue.data ? revenueNote(revenue.data) : "amoCRM ulanmagan"}
        />
      )}
    </dl>
  );
}

function revenueNote({ wonCount, partialCount }: Revenue): string {
  const won = `${formatNumber(wonCount)} bitim`;
  return partialCount > 0 ? `${won}, ${formatNumber(partialCount)} qisman` : won;
}

function TalkTime({ seconds }: { seconds: number }) {
  return talkTimeParts(seconds).map(([value, unit]) => <span key={unit}>{value}<small> {unit} </small></span>);
}

const averageTalk = (seconds: number): string => (
  seconds < 60 ? `${Math.round(seconds)} soniya` : talkTimeParts(seconds).map((part) => part.join(" ")).join(" ")
);

interface TileProps {
  label: string;
  value: ReactNode;
  note: string;
  loading?: boolean;
  action?: ReactNode;
}

function Tile({ label, value, note, loading, action }: TileProps) {
  return (
    <div className="card tile" aria-busy={loading || undefined}>
      <dt>{label}</dt>
      {loading ? (
        <dd className="tile__wait"><span className="sr-only">Yuklanmoqda</span></dd>
      ) : (
        <>
          <dd className="tile__value">{value ?? "—"}</dd>
          <dd className="tile__note">{note}</dd>
          {action && <dd>{action}</dd>}
        </>
      )}
    </div>
  );
}

function HomeCard({ card, focused, onOpen }: { card: Card; focused: boolean; onOpen: (id: string) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) button.current?.focus();
    // Only on the way back, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <button ref={button} type="button" className="card section" onClick={() => onOpen(card.id)}>
      <SectionIcon id={card.icon} />
      <span className="section__text">
        <span className="section__label">{card.label}</span>
        {card.hint && <span className="section__hint">{card.hint}</span>}
      </span>
    </button>
  );
}

function WeakAreas({ summary: { weakAreas, calls } }: { summary: Summary }) {
  return (
    <section className="block" aria-labelledby="weak">
      <h2 id="weak">Ko'proq e'tibor kerak</h2>
      <div className="card weak">
        {weakAreas.length === 0 ? (
          <p>Bu davrda past baholangan mezon yo'q.</p>
        ) : (
          <>
            <p className="muted small">Tahlil qilingan {formatNumber(calls.analyzed)} ta qo'ng'iroqdan nechtasida mezon past baholangan</p>
            <ul className="bars">
              {weakAreas.map((area) => (
                <li key={area.label}>
                  <span>{area.label}</span>
                  <b>{formatNumber(area.calls)} ta</b>
                  <i aria-hidden="true"><span style={{ width: `${Math.min(100, (area.calls / calls.analyzed) * 100)}%` }} /></i>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
