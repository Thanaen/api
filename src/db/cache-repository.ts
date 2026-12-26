import { and, desc, eq, gt, sql } from "drizzle-orm";

import type { TimestampedResult } from "../cache";
import { track, trackException } from "../telemetry";
import { getDb, isDatabaseConfigured } from "./index";
import { cache } from "./schema";

const MAX_ENTRIES_PER_KEY = 4;

// Neon suspends an idle database, and waking it can take several seconds. That is longer
// than fetching the data again from the upstream site.
const QUERY_DEADLINE_MS = 1_500;

// The database is only a cache: when it is slow or down, callers go on without it.
// A query that misses the deadline isn't cancelled, so a late write is still stored.
async function withinDeadline<T>(operation: "read" | "write", query: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      track("db_cache_timeout", { operation, deadline_ms: QUERY_DEADLINE_MS });
      resolve(null);
    }, QUERY_DEADLINE_MS);
  });
  try {
    return await Promise.race([query, deadline]);
  } catch (error) {
    trackException(error, undefined, { operation });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export abstract class CacheRepository {
  static async getWithMeta<T>(
    key: string,
  ): Promise<{ result: TimestampedResult<T>; expiresAt: Date } | null> {
    if (!isDatabaseConfigured()) return null;

    const rows = await withinDeadline(
      "read",
      getDb()
        .select({ data: cache.data, createdAt: cache.createdAt, expiresAt: cache.expiresAt })
        .from(cache)
        .where(and(eq(cache.key, key), gt(cache.expiresAt, sql`now()`)))
        .orderBy(desc(cache.createdAt))
        .limit(1)
        .execute(),
    );

    const row = rows?.[0];
    if (!row) return null;
    return {
      result: { data: row.data as T, lastUpdated: row.createdAt.toISOString() },
      expiresAt: row.expiresAt,
    };
  }

  static async set<T>(key: string, data: T, ttlMs: number): Promise<void> {
    if (!isDatabaseConfigured()) return;

    const db = getDb();
    const expiresAt = new Date(Date.now() + ttlMs);
    const jsonData = JSON.stringify(data);

    // One batch is one round trip and one transaction.
    await withinDeadline(
      "write",
      db.batch([
        db.execute(sql`
          INSERT INTO cache (key, data, expires_at)
          VALUES (${key}, ${jsonData}::jsonb, ${expiresAt})
        `),
        db.execute(sql`
          DELETE FROM cache
          WHERE key = ${key}
            AND id NOT IN (
              SELECT id FROM cache
              WHERE key = ${key}
              ORDER BY created_at DESC
              LIMIT ${MAX_ENTRIES_PER_KEY}
            )
        `),
      ]),
    );
  }

  static async clear(): Promise<void> {
    if (!isDatabaseConfigured()) return;

    await getDb().delete(cache);
  }
}
