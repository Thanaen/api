import { afterEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { Cache, cached } from "../src/cache";
import { getDb } from "../src/db";
import { CacheRepository } from "../src/db/cache-repository";
import { cache } from "../src/db/schema";

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

if (!hasDatabaseUrl) {
  test.skip("CacheRepository integration tests require DATABASE_URL", () => {});
} else {
  afterEach(async () => {
    Cache.clear();
    await CacheRepository.clear();
  });

  describe("CacheRepository", () => {
    test("returns null for missing key", async () => {
      expect(await CacheRepository.getWithMeta("nonexistent")).toBeNull();
    });

    test("returns the latest entry with its date", async () => {
      await CacheRepository.set("key", { a: "old" }, 60_000);
      await CacheRepository.set("key", { a: "new" }, 60_000);
      expect(await CacheRepository.getWithMeta<{ a: string }>("key")).toMatchObject({
        result: {
          data: { a: "new" },
          lastUpdated: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
        },
      });
    });

    test("keeps its date and expiry once copied to memory", async () => {
      await CacheRepository.set("key", "stored", 1_000);
      const stored = await CacheRepository.getWithMeta<string>("key");
      const read = () =>
        cached(
          "key",
          () => 60_000,
          () => Promise.resolve("loaded again"),
        );

      await read();
      await CacheRepository.clear();
      expect(stored?.result).toEqual(await read());

      await Bun.sleep(1_100);
      expect((await read()).data).toBe("loaded again");
    });

    test("ignores expired entries", async () => {
      await CacheRepository.set("key", "value", -1_000);
      expect(await CacheRepository.getWithMeta("key")).toBeNull();
    });

    test("keeps the latest 4 entries of each key", async () => {
      await CacheRepository.set("other", "only-one", 60_000);
      for (let version = 0; version < 5; version++) {
        await CacheRepository.set("key", version, 60_000);
      }

      const rows = await getDb()
        .select({ data: cache.data })
        .from(cache)
        .where(eq(cache.key, "key"))
        .orderBy(cache.createdAt);
      expect(rows.map((row) => row.data)).toEqual([1, 2, 3, 4]);
      expect(await CacheRepository.getWithMeta<string>("other")).toMatchObject({
        result: { data: "only-one" },
      });
    });
  });
}
