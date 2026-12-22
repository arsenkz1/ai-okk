export interface Position {
  latitude: number;
  longitude: number;
}

interface LocationManager {
  isInited: boolean;
  isLocationAvailable: boolean;
  isAccessRequested: boolean;
  isAccessGranted: boolean;
  init(callback: () => void): void;
  getLocation(callback: (position: Position | null) => void): void;
  openSettings(): void;
}

/** The part of Telegram's `window.Telegram.WebApp` this app relies on. */
interface TelegramWebApp {
  initData: string;
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  onEvent(event: "themeChanged", handler: () => void): void;
  LocationManager?: LocationManager;
  BackButton: {
    show(): void;
    hide(): void;
    onClick(handler: () => void): void;
    offClick(handler: () => void): void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

const webApp = window.Telegram?.WebApp;

/** Empty when the page was opened outside Telegram: the script loads anyway. */
export const initData = webApp?.initData ?? "";

const inTelegram = initData !== "";

/** Clients before 6.1 have no header back button; the page shows its own. */
export const hasBackButton = inTelegram && webApp!.isVersionAtLeast("6.1");

export function startTelegram(): void {
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const applyScheme = () => {
    const dark = inTelegram ? webApp!.colorScheme === "dark" : systemDark.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    // Telegram's own header would otherwise keep the user's theme colour.
    // Clients accept an exact colour there since 6.9.
    if (inTelegram && webApp!.isVersionAtLeast("6.9")) {
      const page = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
      // Empty if the stylesheet did not load; Telegram throws on that.
      if (page) {
        webApp!.setHeaderColor(page);
        webApp!.setBackgroundColor(page);
      }
    }
  };
  applyScheme();
  if (inTelegram) {
    webApp!.onEvent("themeChanged", applyScheme);
    webApp!.ready();
    webApp!.expand();
  }
}

export function closeApp(): void {
  webApp?.close();
}

/** Shows the header back button until the returned function is called. */
export function onBack(handler: () => void): () => void {
  if (!hasBackButton) return () => undefined;
  const button = webApp!.BackButton;
  button.onClick(handler);
  button.show();
  return () => {
    button.offClick(handler);
    button.hide();
  };
}

const INIT_TIMEOUT_MS = 3_000;

/**
 * Where the phone is right now. "unsupported": a computer or a client before
 * 8.0; "denied": the person refused, only the settings can change that.
 */
export async function currentPosition(): Promise<Position | "unsupported" | "denied"> {
  const manager = inTelegram && webApp!.isVersionAtLeast("8.0") ? webApp!.LocationManager : undefined;
  if (!manager) return "unsupported";
  if (!manager.isInited) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, INIT_TIMEOUT_MS);
      manager.init(resolve);
    });
  }
  if (!manager.isInited || !manager.isLocationAvailable) return "unsupported";
  // Asked every time: a permission given in the settings may not be known here yet.
  const position = await new Promise<Position | null>((resolve) => manager.getLocation(resolve));
  return position ?? (manager.isAccessGranted ? "unsupported" : "denied");
}

/** Must be called straight from a tap. */
export function openLocationSettings(): void {
  webApp?.LocationManager?.openSettings();
}
