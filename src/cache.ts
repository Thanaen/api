import { CacheRepository } from "./db/cache-repository";

export type TimestampedResult<T> = { data: T; lastUpdated: string };
type Loaded<T> = { data: T; ttlMs: number };

/** For data that upstream may complete soon, such as a programme that isn't fully published. */
export const INCOMPLETE_TTL_MS = 5 * 60_000;

const store = new Map<string, { result: TimestampedResult<unknown>; expiresAt: number }>();
const inFlight = new Map<string, Promise<unknown>>();

export abstract class Cache {
  static getWithMeta<T>(key: string): TimestampedResult<T> | null {
    const entry = store.get(key);
    if (!entry || Date.now() > entry.expiresAt) {
      store.delete(key);
      return null;
    }
    return entry.result as TimestampedResult<T>;
  }

  static set<T>(
    key: string,
    data: T,
    ttlMs: number,
    lastUpdated: string = new Date().toISOString(),
  ): void {
    store.set(key, { result: { data, lastUpdated }, expiresAt: Date.now() + ttlMs });
  }

  /** Lets shared caches, such as the CDN, keep a response as long as the data behind it. */
  static httpHeader(key: string): string {
    const msLeft = (store.get(key)?.expiresAt ?? 0) - Date.now();
    const secondsLeft = Math.max(0, Math.floor(msLeft / 1000));
    return `public, max-age=300, s-maxage=${secondsLeft}, stale-while-revalidate=3600`;
  }

  static clear(): void {
    store.clear();
    inFlight.clear();
  }
}

/**
 * Reads `key` from memory, then from the database, then from `load`, and stores the result.
 * Concurrent callers of the same key share one lookup. A `load` that throws isn't stored.
 */
export async function cached<T>(
  key: string,
  load: () => Promise<Loaded<T>>,
): Promise<TimestampedResult<T>> {
  const inMemory = Cache.getWithMeta<T>(key);
  if (inMemory) return inMemory;

  const pending = inFlight.get(key);
  if (pending) return pending as Promise<TimestampedResult<T>>;

  const lookup = lookUp(key, load).finally(() => inFlight.delete(key));
  inFlight.set(key, lookup);
  return lookup;
}

async function lookUp<T>(
  key: string,
  load: () => Promise<Loaded<T>>,
): Promise<TimestampedResult<T>> {
  const stored = await CacheRepository.getWithMeta<T>(key);
  if (stored) {
    const { data, lastUpdated } = stored.result;
    Cache.set(key, data, stored.expiresAt.getTime() - Date.now(), lastUpdated);
    return stored.result;
  }

  const { data, ttlMs } = await load();
  const lastUpdated = new Date().toISOString();
  Cache.set(key, data, ttlMs, lastUpdated);
  await CacheRepository.set(key, data, ttlMs);
  return { data, lastUpdated };
}
