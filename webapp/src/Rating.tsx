import { useCallback, useRef, useState } from "react";
import type { Period } from "./api";
import { Calls } from "./Calls";
import { Coach } from "./Coach";
import { formatMoney, formatNumber } from "./format";
import { CallTiles, Chips, ErrorCard, LoadingCard, PERIODS, Select, Tile, type CallFigures } from "./parts";
import { ScreenHeader } from "./ScreenHeader";
import { useApi } from "./useApi";

/** Mirrors src/miniapp/team.ts. */
interface Figures extends CallFigures {
  plan: { target: number; achieved: number; percent: number } | null;
}

interface Member extends Figures {
  id: number;
  name: string;
  teamId: number | null;
}

interface Team extends Figures {
  id: number;
  name: string;
  lead: string | null;
  members: number;
  weakAreas: Array<{ label: string; calls: number }>;
}

interface RatingData {
  scope: "team" | "company";
  members: Member[];
  teams: Team[];
}

type RevenueRow = { managerId: number; wonCount: number | null; wonAmount: number | null };

type Metric = "score" | "plan" | "revenue" | "calls";

const METRICS: ReadonlyArray<{ id: Metric; label: string }> = [
  { id: "score", label: "Ball" },
  { id: "plan", label: "Reja" },
  { id: "revenue", label: "Tushum" },
  { id: "calls", label: "Qo'ng'iroq" },
];

const VIEWS = [{ id: "members", label: "Menejerlar" }, { id: "teams", label: "Jamoalar" }] as const;

interface Ranked {
  id: number;
  name: string;
  note: string;
  value: number | null;
}

export function Rating({ onBack }: { onBack: () => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const [metric, setMetric] = useState<Metric>("score");
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("members");
  const [teamId, setTeamId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const leftAt = useRef(0);
  const closeMember = useCallback(() => setOpenId(null), []);

  const { state, retry } = useApi<RatingData>(`/rating?period=${period}`);
  const revenue = useApi<RevenueRow[]>(`/rating/revenue?period=${period}`);
  const data = state.status === "ready" ? state.data : null;
  const won = new Map((revenue.state.status === "ready" ? revenue.state.data : []).map((row) => [row.managerId, row]));

  const open = data?.members.find((member) => member.id === openId);
  if (data && open) {
    const team = data.teams.find((item) => item.id === open.teamId);
    const peers = rank(data.members.filter((member) => member.teamId === open.teamId).map((member) => toRow(member, "", member.avgScore)));
    return (
      <MemberScreen
        member={open}
        team={team?.name ?? null}
        place={open.avgScore === null || !team ? null : { at: peers.findIndex((row) => row.id === open.id) + 1, of: peers.length }}
        period={period}
        revenue={revenue.state.status === "error" ? "failed" : revenue.state.status === "loading" ? "loading" : won.get(open.id) ?? null}
        onBack={closeMember}
      />
    );
  }

  const valueOf = (figures: Figures, memberIds: number[]): number | null => {
    if (metric === "score") return figures.avgScore;
    if (metric === "plan") return figures.plan?.percent ?? null;
    if (metric === "calls") return figures.calls?.total ?? null;
    const amounts = memberIds.flatMap((id) => won.get(id)?.wonAmount ?? []);
    return amounts.length > 0 ? amounts.reduce((sum, amount) => sum + amount, 0) : null;
  };

  const byTeam = view === "teams" && (data?.teams.length ?? 0) > 1;
  const team = byTeam ? undefined : data?.teams.find((item) => item.id === teamId);
  const members = data?.members.filter((member) => teamId === null || member.teamId === teamId) ?? [];
  const rows = !data ? [] : rank(byTeam
    ? data.teams.map((item) => toRow(
      item,
      [`${item.members} kishi`, item.lead && `rahbar: ${item.lead}`].filter(Boolean).join(", "),
      valueOf(item, data.members.filter((member) => member.teamId === item.id).map((member) => member.id)),
    ))
    : members.map((member) => toRow(member, noteOf(member, metric), valueOf(member, [member.id]))));

  const showTeam = (id: number): void => {
    setTeamId(id);
    setView("members");
  };

  const showMember = (id: number): void => {
    leftAt.current = window.scrollY;
    setOpenId(id);
  };

  return (
    <main className="screen">
      <ScreenHeader title="Reyting" note={metric === "plan" ? "Reja har doim joriy oy bo'yicha" : "Tanlangan davr bo'yicha"} icon="rating" onBack={onBack} scrollTo={leftAt.current} />
      <div className="filters">
        {data && data.teams.length > 1 && <Chips label="Kimlar" options={VIEWS} value={view} onChange={setView} />}
        <Chips label="Davr" options={PERIODS} value={period} onChange={setPeriod} />
        <Chips label="Ko'rsatkich" options={METRICS} value={metric} onChange={setMetric} />
        {data && data.teams.length > 1 && !byTeam && (
          <Select label="Jamoa" all="Barchasi" options={data.teams} value={teamId} onChange={setTeamId} />
        )}
      </div>
      {state.status === "loading" && <LoadingCard />}
      {state.status === "error" && <ErrorCard code={state.code} onRetry={retry} />}
      {data && metric === "revenue" && revenue.state.status === "error" && <ErrorCard code={revenue.state.code} onRetry={revenue.retry} />}
      {data && metric === "revenue" && revenue.state.status === "loading" && <LoadingCard />}
      {data && (metric !== "revenue" || revenue.state.status === "ready") && (
        rows.length === 0
          ? <p className="card notice">Hali menejerlar yo'q.</p>
          : <Ranking rows={rows} metric={metric} onOpen={byTeam ? showTeam : showMember} />
      )}
      {team && team.analyzed > 0 && team.weakAreas.length > 0 && (
        <section className="block">
          <h2>Jamoada ko'p uchraydigan zaif joylar</h2>
          <div className="card weak">
            <p className="muted small">{formatNumber(team.analyzed)} ta tahlildan nechtasida mezon past baholangan</p>
            <ul className="bars">
              {team.weakAreas.map((area) => (
                <li key={area.label}>
                  <span>{area.label}</span>
                  <b>{formatNumber(area.calls)} ta</b>
                  <Bar share={area.calls / team.analyzed} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </main>
  );
}

const toRow = ({ id, name }: { id: number; name: string }, note: string, value: number | null): Ranked => ({ id, name, note, value });

/** Highest first; those without a number go last and get no place. */
function rank(rows: Ranked[]): Ranked[] {
  return [...rows].sort((left, right) => (right.value ?? -1) - (left.value ?? -1));
}

function noteOf(member: Member, metric: Metric): string {
  if (metric === "score") return member.analyzed > 0 ? `${formatNumber(member.analyzed)} ta tahlil` : "Tahlil yo'q";
  if (metric === "plan") {
    return member.plan ? `${formatMoney(member.plan.achieved)} / ${formatMoney(member.plan.target)} so'm` : "Reja belgilanmagan";
  }
  if (metric === "calls") return member.calls ? `${formatNumber(member.calls.connected)} tasi ulandi` : "OnlinePBX javob bermadi";
  return "";
}

function show(value: number | null, metric: Metric): string {
  if (value === null) return "—";
  if (metric === "plan") return `${value}%`;
  return metric === "revenue" ? formatMoney(value) : formatNumber(value);
}

function Ranking({ rows, metric, onOpen }: { rows: Ranked[]; metric: Metric; onOpen: (id: number) => void }) {
  // A score is out of 100 and a plan is out of itself; amounts compare to the leader.
  const full = metric === "score" || metric === "plan" ? 100 : Math.max(1, ...rows.map((row) => row.value ?? 0));
  return (
    <ol className="card list">
      {rows.map((row, index) => (
        <li key={row.id}>
          <button type="button" className="row rank" onClick={() => onOpen(row.id)}>
            <span className="rank__place">{row.value === null ? "" : index + 1}</span>
            <span className="row__text">
              <span className="row__label">{row.name}</span>
              {row.note && <span className="row__hint">{row.note}</span>}
            </span>
            <b className="rank__value">{show(row.value, metric)}</b>
            <span className="bars rank__bar"><Bar share={(row.value ?? 0) / full} /></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

const Bar = ({ share }: { share: number }) => (
  <i aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></i>
);

interface MemberScreenProps {
  member: Member;
  team: string | null;
  place: { at: number; of: number } | null;
  period: Period;
  revenue: RevenueRow | null | "loading" | "failed";
  onBack: () => void;
}

function MemberScreen({ member, team, place, period, revenue, onBack }: MemberScreenProps) {
  const [inner, setInner] = useState<"calls" | "coach" | null>(null);
  const closeInner = useCallback(() => setInner(null), []);
  const criteria = useApi<Array<{ label: string; score: number; low: boolean }>>(`/rating/${member.id}?period=${period}`);
  if (inner === "calls") return <Calls start={{ period, managerId: member.id }} onBack={closeInner} />;
  if (inner === "coach") return <Coach start={member.id} onBack={closeInner} />;

  const { plan } = member;
  const amount = typeof revenue === "object" ? revenue?.wonAmount ?? null : null;
  return (
    <main className="screen">
      <ScreenHeader title={member.name} note={[team, PERIODS.find((item) => item.id === period)!.label].filter(Boolean).join(", ")} onBack={onBack} />
      {place && <p className="card notice">Jamoada ball bo'yicha {place.at}-o'rin, jami {place.of} kishi</p>}
      <dl className="tiles">
        <CallTiles figures={member} />
        <Tile
          label="Tushum, so'm"
          loading={revenue === "loading"}
          value={amount === null ? null : formatMoney(amount)}
          note={revenue === "failed" ? "amoCRM javob bermadi" : amount === null ? "amoCRM ulanmagan" : `${formatNumber((revenue as RevenueRow).wonCount ?? 0)} bitim`}
        />
      </dl>
      <section className="block">
        <h2>Oylik reja</h2>
        <div className="card weak">
          {plan ? (
            <ul className="bars">
              <li>
                <span>{formatMoney(plan.achieved)} / {formatMoney(plan.target)} so'm</span>
                <b>{plan.percent}%</b>
                <Bar share={plan.percent / 100} />
              </li>
            </ul>
          ) : <p>Joriy oy uchun reja belgilanmagan.</p>}
        </div>
      </section>
      <section className="block">
        <h2>Mezonlar, eng zaifidan boshlab</h2>
        {criteria.state.status === "loading" && <LoadingCard />}
        {criteria.state.status === "error" && <ErrorCard code={criteria.state.code} onRetry={criteria.retry} />}
        {criteria.state.status === "ready" && (criteria.state.data.length === 0
          ? <p className="card notice">Bu davrda tahlil qilingan qo'ng'iroq yo'q.</p>
          : (
            <ul className="card bars">
              {criteria.state.data.map(({ label, score, low }) => (
                <li key={label} className={low ? "bars__low" : undefined}>
                  <span>{label}{low && <em> past</em>}</span>
                  <b>{String(score).replace(".", ",")} / 10</b>
                  <Bar share={score / 10} />
                </li>
              ))}
            </ul>
          ))}
      </section>
      {member.analyzed > 0 && (
        <div className="confirm">
          <button type="button" className="button" onClick={() => setInner("calls")}>Qo'ng'iroqlarini ko'rish</button>
          <button type="button" className="button button--quiet" onClick={() => setInner("coach")}>AI dan so'rash</button>
        </div>
      )}
    </main>
  );
}
