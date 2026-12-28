import { useCallback, useState, type ComponentType } from "react";
import type { AppScreen, ErrorCode, Profile } from "./api";
import { ERRORS } from "./errors";
import { Calls } from "./Calls";
import { Coach } from "./Coach";
import { chatSections, Home } from "./Home";
import { MyAttendance } from "./MyAttendance";
import logo from "./qadam-logo.webp";
import { OwnerContext } from "./parts";
import { People } from "./People";
import { Phoenix } from "./Phoenix";
import { Plans } from "./Plans";
import { Rating } from "./Rating";
import { Salary } from "./Salary";
import { SectionScreen } from "./SectionScreen";
import { TabBar, tabsFor, useKeyboardOpen } from "./TabBar";
import { TeamAttendance } from "./TeamAttendance";
import { closeApp, initData } from "./telegram";
import { useApi } from "./useApi";

export function App() {
  const { state, retry } = useApi<Profile>("/me");
  if (state.status === "loading") return <Loading />;
  if (state.status === "error") return <ErrorScreen code={state.code} onRetry={retry} />;
  return <OwnerContext.Provider value={state.data.owner}><Screens profile={state.data} /></OwnerContext.Provider>;
}

const SCREENS: Record<AppScreen, ComponentType<{ onBack: () => void }>> = {
  calls: Calls,
  coach: Coach,
  rating: Rating,
  plans: Plans,
  attendance: MyAttendance,
  team_attendance: TeamAttendance,
  salary: Salary,
  people: People,
  phoenix: Phoenix,
};

/** The bot's menu opens the app on a screen (src/bot/keyboards/appMenu.ts). */
const WANTED_SCREEN = new URLSearchParams(window.location.search).get("screen");

function Screens({ profile }: { profile: Profile }) {
  const [openId, setOpenId] = useState<string | null>(() => profile.screens.find((item) => item === WANTED_SCREEN) ?? null);
  // A tap on a tab always lands on its first page, also from deep inside it.
  const [visit, setVisit] = useState(0);
  const typing = useKeyboardOpen();
  // Focus returns to the card that was left.
  const [leftId, setLeftId] = useState<string | null>(null);
  const goHome = useCallback(() => setOpenId(null), []);
  const screen = profile.screens.find((item) => item === openId);
  const section = chatSections(profile).find((item) => item.id === openId);
  const tabs = tabsFor(profile);
  const Screen = screen && SCREENS[screen];

  return (
    <div className={typing ? "app" : "app app--tabs"}>
      {Screen ? <Screen key={visit} onBack={goHome} />
        : section ? <SectionScreen section={section} onBack={goHome} />
        : (
          <Home
            key={visit}
            profile={profile}
            tabs={tabs}
            focusCard={leftId}
            onOpen={(id) => {
              setLeftId(id);
              setOpenId(id);
            }}
          />
        )}
      {!typing && (
        <TabBar
          tabs={tabs}
          current={tabs.find((tab) => tab === screen) ?? null}
          onSelect={(tab) => {
            setLeftId(null);
            setOpenId(tab);
            setVisit((count) => count + 1);
          }}
        />
      )}
    </div>
  );
}

function Loading() {
  return (
    <main className="screen screen--center" aria-busy="true">
      <img className="logo" src={logo} alt="Qadam" />
      <p className="muted" role="status">Yuklanmoqda…</p>
    </main>
  );
}

function ErrorScreen({ code, onRetry }: { code: ErrorCode; onRetry: () => void }) {
  const { title, text, remedy } = ERRORS[code] ?? ERRORS.internal;
  return (
    <main className="screen screen--center">
      <img className="logo" src={logo} alt="Qadam" />
      <div className="message" role="alert">
        <h1>{title}</h1>
        <p className="muted">{text}</p>
      </div>
      {remedy === "retry" && <button type="button" className="button" onClick={onRetry}>Qayta urinish</button>}
      {remedy === "close" && initData && (
        <button type="button" className="button" onClick={closeApp}>Botga qaytish</button>
      )}
    </main>
  );
}
