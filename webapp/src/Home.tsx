import { useEffect, useRef, useState } from "react";
import type { AppScreen, Period, Profile, Revenue, Role, Section, Summary } from "./api";
import { CheckIn } from "./CheckIn";
import { formatMoney, formatNumber, monthName } from "./format";
import { Chevron, SectionIcon } from "./icons";
import { CallTiles, Chips, ErrorCard, PERIODS, Tile } from "./parts";
import { payFor, usePayWeeks, weekLabel } from "./pay";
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
  team: "Menejer qo'shish va chiqarish",
  company: "Bosqichlar, qo'ng'iroqlar holati",
  sync: "OnlinePBX ma'lumotlari",
};

const SCREEN_CARDS: Record<AppScreen, Card> = {
  calls: { id: "calls", icon: "calls", label: "Qo'ng'iroqlar", hint: "Ball va har birining tahlili" },
  coach: { id: "coach", icon: "ai", label: "AI-murabbiy", hint: "Qo'ng'iroqlar bo'yicha maslahat" },
  rating: { id: "rating", icon: "rating", label: "Reyting", hint: "Kim qanday ishlayapti" },
  plans: { id: "plans", icon: "plans", label: "Rejalar", hint: "Oylik reja va bajarilishi" },
  attendance: { id: "attendance", icon: "attendance", label: "Mening davomatim", hint: "Kelgan kunlarim va vaqtim" },
  team_attendance: { id: "team_attendance", icon: "attendance", label: "Davomat", hint: "Kim keldi, ish jadvali" },
  salary: { id: "salary", icon: "salary", label: "Maosh", hint: "Oylikni hisoblash" },
  people: { id: "people", icon: "users", label: "Xodimlar", hint: "Tarkib va sozlamalar" },
  phoenix: { id: "phoenix", icon: "phoenix", label: "Feniks", hint: "Harakatsiz bitimlarni ko'chirish" },
};

interface Card {
  id: string;
  icon: string;
  label: string;
  hint?: string;
}

/** What only the chat can do; an action with a screen of its own would repeat it. */
export function chatSections(profile: Profile): Section[] {
  const left = profile.sections.map((section) => ({ ...section, actions: section.actions.filter((action) => !action.inApp) }));
  // People have a screen; the deal analysis kept beside them in the bot is a report.
  const deals = left.find((section) => section.id === "users")?.actions ?? [];
  return left
    .filter((section) => section.id !== "users")
    .map((section) => (section.id === "reports" ? { ...section, actions: [...section.actions, ...deals] } : section))
    .filter((section) => section.actions.length > 0);
}

/** What the tab bar does not hold: the app's own screens first, then what still runs in the chat. */
function cardsFor(profile: Profile, tabs: AppScreen[]): Card[] {
  return [
    ...profile.screens.filter((screen) => !tabs.includes(screen)).map((screen) => SCREEN_CARDS[screen]),
    ...chatSections(profile).map(({ id, label }) => ({ id, icon: id, label, hint: SECTION_HINTS[id] })),
  ];
}

interface HomeProps {
  profile: Profile;
  tabs: AppScreen[];
  /** The card that was left, to return the focus to. */
  focusCard: string | null;
  onOpen: (cardId: string) => void;
}

export function Home({ profile, tabs, focusCard, onOpen }: HomeProps) {
  useEffect(() => {
    // Coming back to a card, its focus brings the page to it.
    if (!focusCard) window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [period, setPeriod] = useState<Period>("day");
  const summary = useApi<Summary>(`/summary?period=${period}`);
  const revenue = useApi<Revenue | null>(`/revenue?period=${period}`);

  // The plan is monthly whatever the period, so it stays put while another
  // period loads. Null until the first answer.
  const lastSummary = useRef<Summary | null>(null);
  if (summary.state.status === "ready") lastSummary.current = summary.state.data;
  const known = lastSummary.current;
  const cards = cardsFor(profile, tabs);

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
      {profile.role === "manager" && profile.screens.includes("salary") && (
        <PayCard focused={focusCard === "salary"} onOpen={() => onOpen("salary")} />
      )}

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

      {cards.length > 0 && (
        <nav className="block" aria-labelledby="sections">
          <h2 id="sections">Boshqa bo'limlar</h2>
          <ul className="cards">
            {cards.map((card) => (
              <li key={card.id}><HomeCard card={card} focused={card.id === focusCard} onOpen={onOpen} /></li>
            ))}
          </ul>
        </nav>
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
  return (
    <dl className="tiles">
      <CallTiles figures={calls && { calls: calls.volume, analyzed: calls.analyzed, avgScore: calls.avgScore }} />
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

/** What the week has earned so far, or the way to the calculator when a figure is missing. */
function PayCard({ focused, onOpen }: { focused: boolean; onOpen: () => void }) {
  const button = useReturnFocus(focused);
  const { state } = usePayWeeks("current");
  // Before the first arrival of a new week, the week just finished.
  const week = state.status === "ready" ? [...state.data.weeks].reverse().find((item) => payFor(item)) : undefined;
  const pay = week && payFor(week);
  return (
    <button ref={button} type="button" className="card row" onClick={onOpen}>
      <SectionIcon id="salary" />
      <span className="row__text">
        {week && pay ? (
          <>
            <span className="row__hint">Taxminiy maosh, {weekLabel(week)}</span>
            <span className="pay">{formatNumber(pay.total)} so'm</span>
            <span className="row__hint">Hafta rejasi {Math.round(pay.planRatio * 100)}%, {week.days} ish kuni</span>
          </>
        ) : (
          <>
            <span className="row__label">Maosh kalkulyatori</span>
            <span className="row__hint">{state.status === "loading" ? "Hisoblanmoqda…" : "Ish kunlari, reja va sotuv bo'yicha"}</span>
          </>
        )}
      </span>
      <Chevron />
    </button>
  );
}

/** Back from a screen, the focus lands on the card that led there. */
function useReturnFocus(focused: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) button.current?.focus();
    // Only on the way back, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return button;
}

function HomeCard({ card, focused, onOpen }: { card: Card; focused: boolean; onOpen: (id: string) => void }) {
  const button = useReturnFocus(focused);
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
