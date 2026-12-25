import { Elysia, t } from "elysia";

import { Cache } from "../../cache";
import { cinemaModels } from "./model";
import { CinemaService, LISTING_CACHE_KEY } from "./service";

const errorResponse = t.Object(
  { message: t.String({ description: "Human-readable error message" }) },
  { description: "Error response" },
);

export const cinema = new Elysia({ name: "cinema", prefix: "/moncine/movies" })
  .use(cinemaModels)
  // Successful handlers set their own value.
  .onAfterHandle(({ set }) => {
    set.headers["cache-control"] ??= "no-store";
  })
  .get(
    "/",
    {
      response: {
        200: "cinema.movie.list",
        502: errorResponse,
      },
      detail: {
        operationId: "listCinemaMovies",
        summary: "List movies currently showing at Mon Ciné Anglet",
        description:
          "Returns all movies currently showing at Mon Ciné Anglet cinema. Each entry includes the movie title, genres, poster, release date, and runtime. Responses are cached until the next Wednesday (French movie release day), or five minutes when the programme is empty or incomplete, and include a `lastUpdated` timestamp indicating data freshness.",
        tags: ["Mon Ciné Anglet"],
      },
    },
    async ({ set, status }) => {
      try {
        const programme = await CinemaService.list();
        set.headers["cache-control"] = Cache.httpHeader(LISTING_CACHE_KEY);
        return programme;
      } catch {
        return status(502, { message: "Failed to fetch upstream data" });
      }
    },
  )
  .get(
    "/:id",
    {
      params: t.Object({
        id: t.String({ description: "Unique movie ID", example: "317669" }),
      }),
      response: {
        200: "cinema.movie",
        404: errorResponse,
        502: errorResponse,
      },
      detail: {
        operationId: "getCinemaMovieById",
        summary: "Get movie detail by ID",
        description:
          "Returns full details for a specific movie currently showing at Mon Ciné Anglet, including synopsis, casting, direction, and production studio. Returns 404 if no movie in the current programme matches the given ID.",
        tags: ["Mon Ciné Anglet"],
      },
    },
    async ({ params: { id }, set, status }) => {
      try {
        const result = await CinemaService.detail(id);
        if (!result) return status(404, { message: "Movie not found" });
        set.headers["cache-control"] = Cache.httpHeader(LISTING_CACHE_KEY);
        return result;
      } catch {
        return status(502, { message: "Failed to fetch upstream data" });
      }
    },
  );
