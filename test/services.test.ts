import { afterAll, expect, test } from "bun:test";

import { startServer } from "./server";

/** Answers POST requests with `answer`, and keeps their bodies. */
function fakeService(answer: object) {
  const received: unknown[] = [];
  const service = Bun.serve({
    port: 0,
    fetch: async (request) => {
      received.push(await request.json());
      return Response.json(answer);
    },
  });
  afterAll(() => service.stop(true));
  return { url: `http://localhost:${service.port}`, received };
}

test("reports each request to PostHog before it stops", async () => {
  const postHog = fakeService({ status: 1 });
  const { url, stop } = await startServer({ POSTHOG_API_KEY: "key", POSTHOG_HOST: postHog.url });

  await fetch(new URL("/", url), { redirect: "manual" });
  await fetch(new URL("/mcp/", url), { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } });
  await fetch(new URL("/paniersdeladour/paniers/abc", url), { headers: { "user-agent": "tests" } });
  expect(await stop()).toBe(0);

  const events = postHog.received.flatMap((body) => {
    expect(body).toMatchObject({ api_key: "key" });
    return body instanceof Object && "batch" in body ? body.batch : [];
  });
  expect(events).toMatchObject([
    {
      event: "api_request",
      distinct_id: "anonymous",
      properties: { route: "/", path: "/", method: "GET", status_code: 302, source: "rest" },
    },
    {
      event: "api_request",
      distinct_id: "fec52565aa0cf18f",
      properties: { path: "/mcp/", status_code: 405, source: "mcp" },
    },
    {
      event: "api_request",
      distinct_id: "anonymous",
      properties: {
        route: "/paniersdeladour/paniers/:id",
        path: "/paniersdeladour/paniers/abc",
        status_code: 422,
        $useragent: "tests",
      },
    },
  ]);
});

test("serves what the database holds", async () => {
  const basket = { id: 7, name: "Le Panier", price: 20, url: "https://a.test/7", imageUrl: "" };
  const neon = fakeService({
    rows: [
      {
        data: JSON.stringify([basket]),
        created_at: "2026-01-02T03:04:05.678Z",
        expires_at: "2100-01-01T00:00:00.000Z",
      },
    ],
  });
  const { url } = await startServer({
    DATABASE_URL: "postgres://user:password@db.example.com/main",
    NEON_LOCAL_FETCH_ENDPOINT: neon.url,
  });

  const response = await fetch(new URL("/paniersdeladour/paniers/", url));
  expect(await response.json()).toEqual({
    data: [basket],
    lastUpdated: "2026-01-02T03:04:05.678Z",
  });
  expect(neon.received).toMatchObject([{ params: ["paniers:list"] }]);
});
