import { cached, type TimestampedResult } from "../../cache";
import { trackedFetch } from "../../telemetry";
import { secondsUntilNextWednesday4am } from "./cache";
import type { Movie } from "./model";

const BASE_URL = "https://www.moncine-anglet.com";
const THEATER = { id: "P9022", timeZone: "Europe/Paris" };
const LISTING_CACHE_KEY = "cinema:list";
const FETCH_TIMEOUT = 10_000;
const SOURCE = "moncine";

interface UpstreamMovie {
  id: string;
  title: string;
  runtime: number;
  genres: string;
  poster: string;
  casting: string[];
  direction: string[];
  release: string;
  locale: { synopsis: string };
  studio: { name: string };
}

type ScheduleResponse = {
  [theaterId: string]: { schedule?: Record<string, unknown> } | undefined;
} | null;

function currentPlayWeekRange(): { from: string; to: string } {
  const now = new Date();
  const dayOfWeek = now.getUTCDay(); // 0=Sun, 2=Tue
  const daysSinceTuesday = (dayOfWeek - 2 + 7) % 7;

  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - daysSinceTuesday);
  from.setUTCHours(3, 0, 0, 0);

  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + 7);

  return {
    from: from.toISOString().replace(".000Z", ""),
    to: to.toISOString().replace(".000Z", ""),
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await trackedFetch(SOURCE, url, FETCH_TIMEOUT);
  return (await response.json()) as T;
}

export async function fetchScheduleMovieIds(): Promise<string[]> {
  const { from, to } = currentPlayWeekRange();
  const theaters = encodeURIComponent(JSON.stringify(THEATER));
  const url = `${BASE_URL}/api/gatsby-source-boxofficeapi/schedule?from=${from}&theaters=${theaters}&to=${to}`;

  const data = await fetchJson<ScheduleResponse>(url);
  const schedule = data?.[THEATER.id]?.schedule;
  if (!schedule) throw new Error("Upstream schedule is missing the theater");

  return Object.keys(schedule);
}

export async function fetchMovies(ids: string[]): Promise<UpstreamMovie[]> {
  if (ids.length === 0) return [];

  const params = new URLSearchParams();
  params.set("basic", "false");
  params.set("castingLimit", "3");
  for (const id of ids) {
    params.append("ids", id);
  }

  const url = `${BASE_URL}/api/gatsby-source-boxofficeapi/movies?${params}`;
  return fetchJson<UpstreamMovie[]>(url);
}

function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function mapToMovie(movie: UpstreamMovie): Movie {
  const title = movie.title ?? "";
  return {
    id: movie.id,
    title,
    genres: movie.genres ?? "",
    production: movie.studio?.name ?? "",
    casting: movie.casting ?? [],
    direction: movie.direction ?? [],
    poster: movie.poster ?? "",
    releaseDate: movie.release ?? "",
    runtime: movie.runtime ?? 0,
    synopsis: movie.locale?.synopsis ?? "",
    url: `${BASE_URL}/movies/${movie.id}-${slugify(title)}/`,
  };
}

async function fetchProgramme(): Promise<Movie[]> {
  const ids = await fetchScheduleMovieIds();
  const movies = await fetchMovies(ids);
  if (ids.length > 0 && movies.length === 0) {
    throw new Error("Upstream returned none of the scheduled movies");
  }
  return movies.map(mapToMovie);
}

// An empty programme may only mean that the new one isn't published yet.
export const EMPTY_PROGRAMME_TTL_SECONDS = 300;

function programmeTtlMs(movies: Movie[]): number {
  return (
    (movies.length === 0 ? EMPTY_PROGRAMME_TTL_SECONDS : secondsUntilNextWednesday4am()) * 1000
  );
}

export abstract class CinemaService {
  static list(): Promise<TimestampedResult<Movie[]>> {
    return cached(LISTING_CACHE_KEY, programmeTtlMs, fetchProgramme);
  }

  static async detail(id: string): Promise<TimestampedResult<Movie> | null> {
    const { data: movies, lastUpdated } = await this.list();
    const movie = movies.find((m) => m.id === id);
    return movie ? { data: movie, lastUpdated } : null;
  }
}
