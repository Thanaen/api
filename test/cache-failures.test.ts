import { afterAll, afterEach, beforeAll, describe, expect, jest, spyOn, test } from "bun:test";

import { Cache } from "../src/cache";
import { CinemaService } from "../src/modules/cinema/service";
import moviesFixture from "./fixtures/cinema-movies.json";
import scheduleFixture from "./fixtures/cinema-schedule.json";

// Any URL will do: the fetch mock below answers in place of the database.
const originalDatabaseUrl = process.env.DATABASE_URL;
beforeAll(() => {
  process.env.DATABASE_URL ??= "postgres://user:password@db.test.local/cache";
});
afterAll(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
});

const fetchSpy = spyOn(globalThis, "fetch");
afterEach(() => {
  Cache.clear();
  fetchSpy.mockReset();
});
afterAll(() => {
  fetchSpy.mockRestore();
});

function mockFetch(database: () => Promise<Response>) {
  const implementation = (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/schedule?")) return Promise.resolve(Response.json(scheduleFixture));
    if (url.includes("/movies?")) return Promise.resolve(Response.json(moviesFixture));
    return database();
  };
  fetchSpy.mockImplementation(Object.assign(implementation, { preconnect: fetch.preconnect }));
}

describe("database cache failures", () => {
  test("serves upstream data when the database is down", async () => {
    mockFetch(() => Promise.reject(new Error("connection refused")));

    const { data } = await CinemaService.list();

    expect(data).toHaveLength(moviesFixture.length);
  });

  test("serves upstream data when the database doesn't answer", async () => {
    jest.useFakeTimers();
    try {
      mockFetch(() => {
        // Runs once the caller has started its deadline timer.
        queueMicrotask(() => jest.advanceTimersByTime(60_000));
        return new Promise(() => {});
      });

      const { data } = await CinemaService.list();

      expect(data).toHaveLength(moviesFixture.length);
    } finally {
      jest.useRealTimers();
    }
  });
});
