import { useEffect, useState } from "react";
import type { AppScreen, Profile, Role } from "./api";
import { Glyph } from "./icons";

/** Besides the home tab; more would not fit a phone with readable labels. */
const MAX_TABS = 4;

/** What each role opens most, best first; a screen the person does not have gives way to the next. */
const WANTED: Record<Role, AppScreen[]> = {
  manager: ["salary", "calls", "coach", "attendance"],
  teamlead: ["calls", "rating", "people", "coach"],
  rop: ["calls", "rating", "plans", "team_attendance", "people"],
  admin: ["calls", "rating", "people", "team_attendance", "plans"],
};

const TABS: Record<AppScreen, { icon: string; label: string }> = {
  calls: { icon: "calls", label: "Qo'ng'iroqlar" },
  coach: { icon: "ai", label: "AI-murabbiy" },
  rating: { icon: "rating", label: "Reyting" },
  plans: { icon: "plans", label: "Rejalar" },
  attendance: { icon: "attendance", label: "Davomat" },
  team_attendance: { icon: "attendance", label: "Davomat" },
  salary: { icon: "salary", label: "Maosh" },
  people: { icon: "users", label: "Xodimlar" },
  phoenix: { icon: "phoenix", label: "Feniks" },
};

export function tabsFor(profile: Profile): AppScreen[] {
  return WANTED[profile.role].filter((screen) => profile.screens.includes(screen)).slice(0, MAX_TABS);
}

interface TabBarProps {
  tabs: AppScreen[];
  /** Null on the home screen and on everything opened from it. */
  current: AppScreen | null;
  onSelect: (screen: AppScreen | null) => void;
}

export function TabBar({ tabs, current, onSelect }: TabBarProps) {
  const items = [{ screen: null, icon: "home", label: "Asosiy" }, ...tabs.map((screen) => ({ screen, ...TABS[screen] }))];
  return (
    <nav className="tabs" aria-label="Asosiy menyu">
      <ul>
        {items.map(({ screen, icon, label }) => (
          <li key={icon}>
            <button type="button" className="tab" aria-current={screen === current ? "page" : undefined} onClick={() => onSelect(screen)}>
              <Glyph id={icon} />
              {label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const KEYBOARD_MIN_HEIGHT = 120;

/**
 * Whether the phone's keyboard is up: there the bar would only take room from
 * the field. Decided on resize, not on focus: a bar that came back the moment
 * a field lost focus would slide under the finger that is pressing "send".
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let full = { width: viewport.width, height: viewport.height };
    const onResize = (): void => {
      const { width, height } = viewport;
      if (width !== full.width || height > full.height) full = { width, height };
      const typing = document.activeElement?.matches("input, textarea") ?? false;
      setOpen(typing && full.height - height > KEYBOARD_MIN_HEIGHT);
    };
    viewport.addEventListener("resize", onResize);
    return () => viewport.removeEventListener("resize", onResize);
  }, []);
  return open;
}
