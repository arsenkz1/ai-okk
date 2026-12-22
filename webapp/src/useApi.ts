import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, type ErrorCode } from "./api";

export type Loadable<T> =
  | { status: "loading" }
  | { status: "error"; code: ErrorCode }
  | { status: "ready"; data: T };

/** Coming back to a screen within a minute shows it at once. */
const FRESH_MS = 60_000;
const cache = new Map<string, { at: number; data: unknown }>();

function cached<T>(path: string): Loadable<T> {
  const entry = cache.get(path);
  return entry && Date.now() - entry.at < FRESH_MS
    ? { status: "ready", data: entry.data as T }
    : { status: "loading" };
}

export function useApi<T>(path: string): { state: Loadable<T>; retry: () => void; reload: () => Promise<void> } {
  const [result, setResult] = useState<{ path: string; state: Loadable<T> }>(() => ({ path, state: cached<T>(path) }));
  const [attempt, setAttempt] = useState(0);
  // After a path change the old answer must not be shown under the new title.
  const state = result.path === path ? result.state : cached<T>(path);
  const loading = state.status === "loading";

  useEffect(() => {
    if (!loading) return;
    let current = true;
    apiGet<T>(path).then(
      (data) => {
        cache.set(path, { at: Date.now(), data });
        if (current) setResult({ path, state: { status: "ready", data } });
      },
      (error: unknown) => {
        if (current) setResult({ path, state: { status: "error", code: error instanceof ApiError ? error.code : "internal" } });
      },
    );
    return () => {
      current = false;
    };
  }, [path, loading, attempt]);

  const retry = useCallback(() => {
    setResult({ path, state: { status: "loading" } });
    setAttempt((count) => count + 1);
  }, [path]);

  /** After a change: fresh data replaces the old without a loading state. */
  const reload = useCallback(async () => {
    // Other months and screens may show the same change.
    cache.clear();
    const data = await apiGet<T>(path);
    cache.set(path, { at: Date.now(), data });
    setResult({ path, state: { status: "ready", data } });
  }, [path]);

  return { state, retry, reload };
}
