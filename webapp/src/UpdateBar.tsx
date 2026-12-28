import { useEffect, useState } from "react";

/**
 * Telegram keeps a minimised app open for days, and an open page never learns
 * of a deploy. Asked on opening, on coming back and now and then in between.
 * The person decides when to reload: a form may be half filled.
 */

const CHECK_EVERY_MS = 10 * 60_000;
/** Vite names the bundle after its content. */
const BUNDLE = /assets\/index-[\w-]+\.js/;

const running = BUNDLE.exec(document.querySelector<HTMLScriptElement>("script[type=module]")?.src ?? "")?.[0];

async function isOutdated(): Promise<boolean> {
  try {
    const response = await fetch(import.meta.env.BASE_URL, { cache: "no-store" });
    // While a deploy restarts the server the answer is not the page.
    const latest = response.ok ? BUNDLE.exec(await response.text())?.[0] : undefined;
    return latest !== undefined && latest !== running;
  } catch {
    return false;
  }
}

export function UpdateBar() {
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    // The development page has no bundle.
    if (!running || outdated) return;
    let current = true;
    const check = (): void => {
      if (document.visibilityState === "visible") void isOutdated().then((answer) => current && answer && setOutdated(true));
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [outdated]);

  if (!outdated) return null;
  return (
    <aside className="update" role="status" aria-label="Yangilanish">
      <p>Ilovaning yangi versiyasi tayyor</p>
      <button type="button" className="button" onClick={() => window.location.reload()}>Yangilash</button>
    </aside>
  );
}
