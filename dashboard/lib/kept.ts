// An answer kept per key for `ms` (the trackers' answers: RNF4), shared by concurrent calls; a failed answer is dropped
// at once, so the next call asks again. `at` is when the answer in use was asked.
export function keptFor<T>(ms: number) {
  const cache = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string, now: number, ask: () => Promise<T>) => {
    const hit = cache.get(key);
    if (hit && now - hit.at < ms) return hit;
    const entry = { at: now, value: ask() };
    cache.set(key, entry);
    entry.value.catch(() => cache.get(key) === entry && cache.delete(key));
    return entry;
  };
}
