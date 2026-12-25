import { CacheRepository } from "./db/cache-repository";

export type TimestampedResult<T> = { data: T; lastUpdated: string };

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
  ttlMs: (data: T) => number,
  load: () => Promise<T>,
): Promise<TimestampedResult<T>> {
  const inMemory = Cache.getWithMeta<T>(key);
  if (inMemory) return inMemory;

  const pending = inFlight.get(key);
  if (pending) return pending as Promise<TimestampedResult<T>>;

  const lookup = lookUp(key, ttlMs, load).finally(() => inFlight.delete(key));
  inFlight.set(key, lookup);
  return lookup;
}

async function lookUp<T>(
  key: string,
  ttlMs: (data: T) => number,
  load: () => Promise<T>,
): Promise<TimestampedResult<T>> {
  const stored = await CacheRepository.getWithMeta<T>(key);
  if (stored) {
    const { data, lastUpdated } = stored.result;
    Cache.set(key, data, stored.expiresAt.getTime() - Date.now(), lastUpdated);
    return stored.result;
  }

  const data = await load();
  const lastUpdated = new Date().toISOString();
  const ttl = ttlMs(data);
  Cache.set(key, data, ttl, lastUpdated);
  await CacheRepository.set(key, data, ttl);
  return { data, lastUpdated };
}
