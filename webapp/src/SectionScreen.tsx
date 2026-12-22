import { useState } from "react";
import { runAction, type Action, type Section } from "./api";
import { errorText } from "./errors";
import { Chevron } from "./icons";
import { ScreenHeader } from "./ScreenHeader";
import { closeApp } from "./telegram";

type Launch = { status: "idle" | "sent" } | { status: "sending"; key: string } | { status: "failed"; text: string };

const keyOf = (action: Action): string => `${action.id}:${action.arg ?? ""}`;

export function SectionScreen({ section, onBack: goBack }: { section: Section; onBack: () => void }) {
  const [launch, setLaunch] = useState<Launch>({ status: "idle" });

  async function start(action: Action): Promise<void> {
    if (launch.status === "sending") return;
    setLaunch({ status: "sending", key: keyOf(action) });
    try {
      await runAction(action);
      setLaunch({ status: "sent" });
      // The bot answers in the chat right behind the app.
      closeApp();
    } catch (error) {
      setLaunch({ status: "failed", text: errorText(error) });
    }
  }

  return (
    <main className="screen">
      <ScreenHeader title={section.label} note="Tanlang, javob botdagi chatga keladi" icon={section.id} onBack={goBack} />
      <div role="status">
        {launch.status === "sent" && <p className="card notice">So'rov botga yuborildi. Javobni chatda ko'ring.</p>}
      </div>
      {launch.status === "failed" && <p className="card notice notice--error" role="alert">{launch.text}</p>}
      <ul className="card list">
        {section.actions.map((action) => {
          const sending = launch.status === "sending" && launch.key === keyOf(action);
          return (
            <li key={keyOf(action)}>
              <button type="button" className="row" aria-disabled={launch.status === "sending"} onClick={() => void start(action)}>
                <span className="row__text">
                  <span className="row__label">{action.label}</span>
                  {(sending || action.hint) && <span className="row__hint">{sending ? "Yuborilmoqda…" : action.hint}</span>}
                  {action.confirm && <span className="tag">Botda tasdiq so'raladi</span>}
                </span>
                <Chevron />
              </button>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
