import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { Cache, cached } from "../src/cache";
import { secondsUntilNextSaturday1am } from "../src/modules/paniers/cache";

afterEach(() => {
  Cache.clear();
  setSystemTime();
});

describe("Cache.getWithMeta", () => {
  test("returns null for missing key", () => {
    expect(Cache.getWithMeta("nonexistent")).toBeNull();
  });

  test("returns the data and its date until the TTL expires", () => {
    setSystemTime(new Date("2026-12-24T10:00:00.000Z"));
    Cache.set("key", { a: 1 }, 60_000);

    setSystemTime(new Date("2026-12-24T10:01:00.000Z"));
    expect(Cache.getWithMeta<{ a: number }>("key")).toEqual({
      data: { a: 1 },
      lastUpdated: "2026-12-24T10:00:00.000Z",
    });

    setSystemTime(new Date("2026-12-24T10:01:00.001Z"));
    expect(Cache.getWithMeta("key")).toBeNull();
  });
});

describe("cached", () => {
  test("shares one load between concurrent callers, and loads again after a failure", async () => {
    let loads = 0;
    const load = async () => {
      loads++;
      await Bun.sleep(1);
      if (loads === 1) throw new Error("upstream down");
      return { data: loads, ttlMs: 60_000 };
    };
    const twice = () => Promise.allSettled([1, 2].map(() => cached("key", load)));

    expect((await twice()).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(await twice()).toMatchObject([{ value: { data: 2 } }, { value: { data: 2 } }]);
    expect(loads).toBe(2);
  });
});

describe("secondsUntilNextSaturday1am", () => {
  test.each([
    ["the day before", "2026-12-25T01:00:00Z", 24 * 3600],
    ["earlier the same day", "2026-12-26T00:00:00Z", 3600],
    ["exactly on time", "2026-12-26T01:00:00Z", 7 * 24 * 3600],
    ["less than a minute before", "2026-12-26T00:59:30Z", 60],
  ])("%s", (_, now, expected) => {
    setSystemTime(new Date(now));
    expect(secondsUntilNextSaturday1am()).toBe(expected);
  });
});
