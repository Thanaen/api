import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";

import { secondsUntilNextWednesday4am } from "../src/modules/cinema/cache";
import { fetchScheduleMovieIds, mapToMovie } from "../src/modules/cinema/service";
import moviesFixture from "./fixtures/cinema-movies.json";
import scheduleFixture from "./fixtures/cinema-schedule.json";

type UpstreamMovie = Parameters<typeof mapToMovie>[0];

describe("secondsUntilNextWednesday4am", () => {
  afterEach(() => {
    setSystemTime();
  });

  test.each([
    ["the day before", "2026-12-22T04:00:00Z", 24 * 3600],
    ["earlier the same day", "2026-12-23T03:00:00Z", 3600],
    ["exactly on time", "2026-12-23T04:00:00Z", 7 * 24 * 3600],
    ["less than a minute before", "2026-12-23T03:59:30Z", 60],
  ])("%s", (_, now, expected) => {
    setSystemTime(new Date(now));
    expect(secondsUntilNextWednesday4am()).toBe(expected);
  });
});

test("fetchScheduleMovieIds reads the IDs of the theater's schedule", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(scheduleFixture));
  try {
    expect((await fetchScheduleMovieIds()).sort()).toEqual(["1000016304", "317669", "327878"]);
  } finally {
    fetchSpy.mockRestore();
  }
});

test("fetchScheduleMovieIds rejects a response without the theater", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
  try {
    await expect(fetchScheduleMovieIds()).rejects.toThrow();
  } finally {
    fetchSpy.mockRestore();
  }
});

describe("mapToMovie", () => {
  test("maps every field", () => {
    expect(mapToMovie(moviesFixture[0])).toEqual({
      id: "317669",
      title: "Marsupilami",
      genres: "Comédie, Aventure, Famille",
      production: "Pathé Films",
      casting: ["Philippe Lacheau", "Jamel Debbouze", "Élodie Fontan"],
      direction: ["Philippe Lacheau"],
      poster: "https://all.web.img.acsta.net/img/b2/cb/b2cb998b62863d43cdd9a5f49c5ea4e6.jpg",
      releaseDate: "2026-02-04T00:00:00.000Z",
      runtime: 5940,
      synopsis: "Pour sauver son emploi, David accepte un plan foireux.",
      url: "https://www.moncine-anglet.com/movies/317669-marsupilami/",
    });
  });

  test("fills in fields the upstream site leaves out", () => {
    const partial = { id: "999", title: "Test" } as UpstreamMovie;
    expect(mapToMovie(partial)).toEqual({
      id: "999",
      title: "Test",
      genres: "",
      production: "",
      casting: [],
      direction: [],
      poster: "",
      releaseDate: "",
      runtime: 0,
      synopsis: "",
      url: "https://www.moncine-anglet.com/movies/999-test/",
    });
  });
});
