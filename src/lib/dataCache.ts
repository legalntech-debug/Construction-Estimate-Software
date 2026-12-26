// Small stale-while-revalidate cache shared by the whole app.
//
//  - Memory (module scope): survives client-side navigation, so coming back to a page is instant.
//  - sessionStorage: survives a reload of the tab (skipped for very large values).
//  - Cached data is shown immediately, then replaced by fresh data when the network answers.
//
// Never cache secrets here. Keys must include the user id when the data is per user.

type Entry = { t: number; v: unknown };

const mem = new Map<string, Entry>();
const PREFIX = 'swr_v1:';
const MAX_STORED_CHARS = 1_500_000; // ~1.5 MB per key; bigger values stay in memory only

const hasWindow = () => typeof window !== 'undefined';

export function cacheGet<T>(key: string, maxAgeMs = Infinity): T | undefined {
  const hit = mem.get(key);
  if (hit) return Date.now() - hit.t <= maxAgeMs ? (hit.v as T) : undefined;
  if (!hasWindow()) return undefined;
  try {
    const raw = window.sessionStorage.getItem(PREFIX + key);
    if (!raw) return undefined;
    const e = JSON.parse(raw) as Entry;
    mem.set(key, e);
    return Date.now() - e.t <= maxAgeMs ? (e.v as T) : undefined;
  } catch {
    return undefined;
  }
}

export function cacheSet<T>(key: string, value: T): void {
  const e: Entry = { t: Date.now(), v: value };
  mem.set(key, e);
  if (!hasWindow()) return;
  try {
    const raw = JSON.stringify(e);
    if (raw.length <= MAX_STORED_CHARS) window.sessionStorage.setItem(PREFIX + key, raw);
    else window.sessionStorage.removeItem(PREFIX + key);
  } catch { /* storage full or blocked - memory copy is enough */ }
}

export function cacheClear(prefix = ''): void {
  Array.from(mem.keys()).filter((k) => k.startsWith(prefix)).forEach((k) => mem.delete(k));
  if (!hasWindow()) return;
  try {
    Object.keys(window.sessionStorage)
      .filter((k) => k.startsWith(PREFIX + prefix))
      .forEach((k) => window.sessionStorage.removeItem(k));
  } catch { /* ignore */ }
}

/** Age of a cached value in ms (Infinity when missing). */
export function cacheAge(key: string): number {
  const hit = mem.get(key);
  return hit ? Date.now() - hit.t : Infinity;
}

const inflight = new Map<string, Promise<unknown>>();

/**
 * Stale-while-revalidate.
 *  - `onData(value, fromCache)` is called with the cached value at once (if any), then with the fresh value.
 *  - Identical requests that are already running are shared (no duplicate network calls).
 *  - A fresh value is only stored when the fetcher did not throw.
 */
export async function swr<T>(
  key: string,
  fetcher: () => Promise<T>,
  onData: (value: T, fromCache: boolean) => void,
  opts: { freshMs?: number } = {}
): Promise<T | undefined> {
  const cached = cacheGet<T>(key);
  if (cached !== undefined) {
    onData(cached, true);
    if (opts.freshMs && cacheAge(key) < opts.freshMs) return cached; // still fresh: no network call
  }
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = fetcher().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  const fresh = await p;
  cacheSet(key, fresh);
  onData(fresh, false);
  return fresh;
}

/* ---------- retry helpers (a slow or briefly failing query must not break a whole screen) ---------- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isTimeoutError = (e: any): boolean =>
  !!e && (e.code === '57014' || /statement timeout|canceling statement|timeout|timed out|Failed to fetch|NetworkError|fetch failed/i.test(String(e.message || e)));

/**
 * Runs a Supabase-style call `{ data, error }` and retries transient failures (timeouts, network) with a short back-off.
 * A permanent error (missing table, permission) is returned immediately.
 */
export async function withRetry<R extends { error?: any; data?: any }>(fn: () => PromiseLike<R>, tries = 3, baseMs = 400): Promise<R> {
  let last: R | undefined;
  for (let i = 0; i < tries; i++) {
    try {
      last = await fn();
    } catch (e: any) {
      last = { error: { message: e?.message || String(e) } } as R;
    }
    if (!last?.error || !isTimeoutError(last.error)) return last as R;
    await sleep(baseMs * (i + 1));
  }
  return last as R;
}
