import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";

import { Cache } from "../src/cache";
import { cinema } from "../src/modules/cinema";
import { CinemaService } from "../src/modules/cinema/service";
import moviesFixture from "./fixtures/cinema-movies.json";
import scheduleFixture from "./fixtures/cinema-schedule.json";

const handle = (path: string) =>
  cinema.handle(new Request(`http://localhost/moncine/movies${path}`));

afterEach(() => {
  Cache.clear();
});

const mockMovie = {
  id: "317669",
  title: "Marsupilami",
  genres: "Comédie, Aventure, Famille",
  production: "Pathé Films",
  casting: ["Philippe Lacheau", "Jamel Debbouze"],
  direction: ["Philippe Lacheau"],
  poster: "https://all.web.img.acsta.net/img/example.jpg",
  releaseDate: "2026-02-04T00:00:00.000Z",
  runtime: 5940,
  synopsis: "Pour sauver son emploi...",
  url: "https://www.moncine-anglet.com/movies/317669-marsupilami/",
};

describe("GET /moncine/movies", () => {
  test("returns 200 with array of movies from cache", async () => {
    Cache.set("cinema:list", [mockMovie], 60_000);
    const res = await handle("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(
      /^public, max-age=300, s-maxage=\d+, stale-while-revalidate=3600$/,
    );

    const body = await res.json();
    expect(body).toEqual({ data: [mockMovie], lastUpdated: expect.any(String) });
  });

  test("keeps an empty programme for five minutes only", async () => {
    const spy = spyOn(globalThis, "fetch");
    try {
      spy.mockResolvedValueOnce(Response.json({ P9022: { schedule: {} } }));
      const empty = await handle("/");
      expect(empty.status).toBe(200);
      expect(empty.headers.get("cache-control")).toMatch(/s-maxage=(300|299),/);
      expect((await empty.json()).data).toEqual([]);

      setSystemTime(new Date(Date.now() + 301_000));
      spy.mockResolvedValueOnce(Response.json(scheduleFixture));
      spy.mockResolvedValueOnce(Response.json(moviesFixture));
      expect((await (await handle("/")).json()).data).toHaveLength(moviesFixture.length);
    } finally {
      spy.mockRestore();
      setSystemTime();
    }
  });

  test("asks again after five minutes when a scheduled movie is missing", async () => {
    const [missing] = moviesFixture;
    const spy = spyOn(globalThis, "fetch");
    try {
      spy.mockResolvedValueOnce(Response.json(scheduleFixture));
      spy.mockResolvedValueOnce(Response.json([{ ...missing, id: "327878" }]));
      expect((await handle(`/${missing.id}`)).status).toBe(404);
      expect((await handle("/")).headers.get("cache-control")).toMatch(/s-maxage=(300|299),/);

      setSystemTime(new Date(Date.now() + 301_000));
      spy.mockResolvedValueOnce(Response.json(scheduleFixture));
      spy.mockResolvedValueOnce(Response.json(moviesFixture));
      expect((await handle(`/${missing.id}`)).status).toBe(200);
    } finally {
      spy.mockRestore();
      setSystemTime();
    }
  });

  test("returns 502 when none of the scheduled movies come back", async () => {
    const spy = spyOn(globalThis, "fetch");
    spy.mockResolvedValueOnce(Response.json(scheduleFixture));
    spy.mockResolvedValueOnce(Response.json([]));
    const res = await handle("/");
    spy.mockRestore();
    expect(res.status).toBe(502);
  });

  test("returns 502 when service throws", async () => {
    const spy = spyOn(CinemaService, "list").mockImplementation(() =>
      Promise.reject(new Error("upstream down")),
    );
    const res = await handle("/");
    spy.mockRestore();
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const data = await res.json();
    expect(data.message).toBe("Failed to fetch upstream data");
  });
});

describe("GET /moncine/movies/:id", () => {
  test("returns 200 with movie detail from cache", async () => {
    Cache.set("cinema:list", [mockMovie], 60_000);
    const res = await handle("/317669");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(
      /^public, max-age=300, s-maxage=\d+, stale-while-revalidate=3600$/,
    );

    const body = await res.json();
    expect(body).toEqual({ data: mockMovie, lastUpdated: expect.any(String) });
  });

  test("returns 404 for unknown ID", async () => {
    Cache.set("cinema:list", [mockMovie], 60_000);
    const res = await handle("/999999");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const data = await res.json();
    expect(data.message).toBe("Movie not found");
  });

  test("returns 502 when service throws", async () => {
    const spy = spyOn(CinemaService, "detail").mockImplementation(() =>
      Promise.reject(new Error("upstream down")),
    );
    const res = await handle("/317669");
    spy.mockRestore();
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const data = await res.json();
    expect(data.message).toBe("Failed to fetch upstream data");
  });
});
