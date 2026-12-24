import { openapi } from "@elysia/openapi";
import { Elysia, NotFound, ParseError, ValidationError } from "elysia";
import { autoHead } from "elysia/auto-head";

import { cinema } from "./modules/cinema";
import { mcp } from "./modules/mcp";
import { paniers } from "./modules/paniers";
import { clientIp, flush, hashIp, track, trackException } from "./telemetry";

const requestStartedAt = new WeakMap<Request, number>();

const app = new Elysia({ name: "api" })
  .onRequest(({ request }) => {
    requestStartedAt.set(request, Date.now());
  })
  .onAfterResponse(async ({ request, set, route }) => {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const ip = clientIp(request);
    const statusCode = typeof set.status === "number" ? set.status : 200;
    const now = Date.now();

    track(
      "api_request",
      {
        route: route || pathname,
        path: pathname,
        method: request.method,
        status_code: statusCode,
        duration_ms: now - (requestStartedAt.get(request) ?? now),
        source: pathname.startsWith("/mcp") ? "mcp" : "rest",
        $useragent: request.headers.get("user-agent") ?? "",
      },
      hashIp(ip),
    );

    await flush();
  })
  // Elysia 2 answers these two with problem documents. Clients of the public API
  // already rely on the bodies below, so keep them.
  .onError(NotFound, ({ status }) => status(404, "NOT_FOUND"))
  .onError(ValidationError, ({ error, status }) => {
    if (error.type === "response") return;
    return status(422, { type: "validation", on: error.type, found: error.value });
  })
  // Expected failures were answered above, so only genuine ones reach error tracking.
  .onError(({ error, request, route }) => {
    if (error instanceof ParseError) return;

    const ip = clientIp(request);
    const url = new URL(request.url);
    trackException(error, hashIp(ip), {
      route: route || url.pathname,
      method: request.method,
    });
  })
  .use(
    openapi({
      openapiVersion: "3.0.3",
      exclude: { methods: ["OPTIONS", "HEAD"] },
      documentation: {
        info: {
          title: "Thanaen API",
          version: "1.0.0",
          description:
            "Public API providing structured JSON access to data scraped from partner sites. Responses are cached and include a `lastUpdated` timestamp indicating when the upstream data was last fetched.",
          contact: {
            name: "Thanaen",
            url: "https://thanaen.dev",
          },
        },
        tags: [
          {
            name: "Paniers de l'Adour",
            description:
              "Seasonal baskets from panierdeladour.com — list available baskets or get full details including composition and product origins.",
          },
          {
            name: "Mon Ciné Anglet",
            description:
              "Movies currently showing at Mon Ciné Anglet — list the current programme or get full details including synopsis, casting, and production.",
          },
        ],
        externalDocs: {
          description: "Source code",
          url: "https://github.com/Thanaen/api",
        },
      },
    }),
  )
  .use(paniers)
  .use(cinema)
  .use(mcp)
  .get("/", { detail: { hide: true } }, ({ redirect }) => redirect("https://thanaen.dev"))
  .use(autoHead());

export default app;
