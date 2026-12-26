import { openapi } from "@elysia/openapi";
import { Elysia, NotFound, ValidationError } from "elysia";
import { autoHead } from "elysia/auto-head";

import { cinema } from "./modules/cinema";
import { mcp } from "./modules/mcp";
import { paniers } from "./modules/paniers";
import { clientIp, flush, hashIp, track, trackException } from "./telemetry";

// `derive` would skip unknown routes and rejected parameters in Elysia 2, while
// `onRequest` sees every request.
const requestStartedAt = new WeakMap<Request, number>();

// With `abortSignal`, Elysia skips the remaining hooks when a client disconnects, so
// abandoned requests would be missing from telemetry.
const app = new Elysia({ name: "api", abortSignal: false })
  .onRequest(({ request, set }) => {
    requestStartedAt.set(request, Date.now());

    // The REST API is public and has no credentials, so any website may read it.
    // MCP validates origins itself.
    if (/^\/mcp\/?$/.test(new URL(request.url).pathname)) return;
    set.headers["access-control-allow-origin"] = "*";
    if (request.method === "OPTIONS") {
      set.headers["access-control-allow-methods"] = "GET, HEAD, OPTIONS";
      set.headers["access-control-allow-headers"] = "*";
      set.headers["access-control-max-age"] = "86400";
      set.status = 204; // Read by the telemetry hook.
      return new Response(null, { status: 204 });
    }
  })
  .onAfterResponse(async ({ request, responseValue, set, route }) => {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const ip = clientIp(request);
    // Handlers that return a `Response`, such as MCP and redirects, don't update `set`.
    const statusCode =
      responseValue instanceof Response ? responseValue.status : (set.status ?? 200);
    const startedAt = requestStartedAt.get(request);

    track(
      "api_request",
      {
        route: route || pathname,
        path: pathname,
        method: request.method,
        status_code: statusCode,
        duration_ms: startedAt === undefined ? undefined : Date.now() - startedAt,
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
    // A response that breaks its own schema is our bug: answer 500 and track it below.
    if (error.type === "response") return;
    return status(422, { type: "validation", on: error.type, found: error.value });
  })
  // Expected failures were answered above, so only genuine ones reach error tracking.
  .onError(({ error, request, route }) => {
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
