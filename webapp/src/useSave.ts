import { useState } from "react";
import { apiPost } from "./api";
import { errorText } from "./errors";

/** Runs one change at a time and says how it went. */
export function useSave(onChanged: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The server's answer, or null when the change did not go through. */
  const save = async <T = object,>(path: string, body: unknown): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      const answer = await apiPost<T>(path, body);
      await onChanged();
      return answer;
    } catch (failure) {
      setError(errorText(failure));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, save };
}
