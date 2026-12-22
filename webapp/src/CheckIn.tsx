import { useState } from "react";
import { apiPost, runAction } from "./api";
import type { Day } from "./attendance";
import { errorText } from "./errors";
import { formatDistance, formatMinute, formatTime } from "./format";
import { ErrorCard, LoadingCard } from "./parts";
import { closeApp, currentPosition, openLocationSettings } from "./telegram";
import { useApi } from "./useApi";

type Answer = { kind: "accepted" | "already" | "no_office" } | { kind: "too_far"; office: string; distance: number };

type Problem = { text: string; settings?: boolean };

/** Today's shift and the "Keldim" button; after the arrival, its time. */
export function CheckIn({ onDone }: { onDone?: () => Promise<void> }) {
  const { state, retry, reload } = useApi<Day>("/attendance/today");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  if (state.status === "loading") return <LoadingCard />;
  if (state.status === "error") return <ErrorCard code={state.code} onRetry={retry} />;
  const day = state.data;

  if (day.arrivedAt) {
    return (
      <section className="card checkin checkin--done">
        <p>
          <b>{formatTime(day.arrivedAt)} da keldingiz</b>
          <span className="muted small">{day.lateMinutes === null ? "Vaqtida" : `${day.lateMinutes} daqiqa kechikish`}</span>
        </p>
      </section>
    );
  }

  async function arrive(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const position = await currentPosition();
      if (position === "denied") {
        setProblem({ text: "Joylashuvga ruxsat berilmagan. Sozlamalarda ruxsat bering va qayta bosing.", settings: true });
        return;
      }
      if (position === "unsupported") {
        // No GPS here (a computer, an old client): the bot asks in the chat.
        await runAction({ id: "keldim" });
        setProblem({ text: "Bu qurilmada joylashuvni aniqlab bo'lmadi. Bot chatda so'radi, joylashuvni o'sha yerga yuboring." });
        closeApp();
        return;
      }
      const answer = await apiPost<Answer>("/attendance/check-in", { latitude: position.latitude, longitude: position.longitude });
      if (answer.kind === "too_far") {
        setProblem({ text: `Siz hali ofisda emassiz: «${answer.office}» gacha ${formatDistance(answer.distance)}. Yetib kelganingizda yana bosing.` });
      } else if (answer.kind === "no_office") {
        setProblem({ text: "Ofis manzili hali kiritilmagan. Administratorga murojaat qiling." });
      } else {
        await Promise.all([reload(), onDone?.()]);
      }
    } catch (error) {
      setProblem({ text: errorText(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card checkin">
      <p>
        <b>{day.status === "absent" ? "Kelganingiz hali belgilanmagan" : "Ishga keldingizmi?"}</b>
        <span className="muted small">
          {day.shift ? `Bugungi ish vaqti ${formatMinute(day.shift.start)}–${formatMinute(day.shift.end)}` : day.status === "off" ? "Bugun dam olish kuningiz" : "Ish jadvali hali belgilanmagan"}
        </span>
      </p>
      <button type="button" className="button" disabled={busy} onClick={() => void arrive()}>{busy ? "Joylashuv aniqlanmoqda…" : "Keldim"}</button>
      {problem && (
        <div className="checkin__problem" role="alert">
          <p>{problem.text}</p>
          {problem.settings && <button type="button" className="link" onClick={openLocationSettings}>Sozlamalarni ochish</button>}
        </div>
      )}
    </section>
  );
}
