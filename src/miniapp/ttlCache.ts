/**
 * Remembers the result of a slow read for a short time, and shares one read
 * between everyone who asks while it is running. Failures are not kept. In
 * memory on purpose: the app runs as one process and the data is disposable.
 */
export function createTtlCache<T>(ttlMs: number, now: () => number = Date.now) {
  const entries = new Map<string, { expiresAt: number; value: Promise<T> }>();
  const read = (key: string, load: () => Promise<T>): Promise<T> => {
    for (const [other, entry] of entries) if (entry.expiresAt <= now()) entries.delete(other);
    const known = entries.get(key);
    if (known) return known.value;
    const value = load();
    const entry = { expiresAt: now() + ttlMs, value };
    entries.set(key, entry);
    value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return value;
  };
  return Object.assign(read, { clear: () => entries.clear() });
}
