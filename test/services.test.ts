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

test("serves what the database holds, and loads the rest of it without asking a site", async () => {
  const basket = { id: 7, name: "Le Panier", price: 20, url: "https://a.test/7", imageUrl: "" };
  const { url: _, ...summary } = basket;
  const detail = { ...summary, description: "", weight: "", servings: "", composition: [] };
  const stored = new Map<string, unknown>([
    ["cinema:list", []],
    ["paniers:list", [basket]],
    ["paniers:detail:7", detail],
  ]);
  const read = new Set<string>();
  const complete = Promise.withResolvers<void>();
  const neon = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const query: unknown = await request.json();
      const params = query instanceof Object && "params" in query ? query.params : [];
      const key = Array.isArray(params) ? String(params[0]) : "";
      if (!stored.has(key)) return Response.json({ rows: [] });
      read.add(key);
      if (read.size === stored.size) complete.resolve();
      const row = {
        data: JSON.stringify(stored.get(key)),
        created_at: "2026-01-02T03:04:05.678Z",
        expires_at: "2100-01-01T00:00:00.000Z",
      };
      return Response.json({ rows: [row] });
    },
  });
  afterAll(() => neon.stop(true));
  const { url } = await startServer({
    DATABASE_URL: "postgres://user:password@db.example.com/main",
    NEON_LOCAL_FETCH_ENDPOINT: neon.url.href,
  });

  const response = await fetch(new URL("/paniersdeladour/paniers/", url));
  expect(await response.json()).toEqual({
    data: [basket],
    lastUpdated: "2026-01-02T03:04:05.678Z",
  });
  await complete.promise;
});

test("serves what is in memory while every worker waits for a site", async () => {
  const asked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const site = Bun.serve({
    port: 0,
    fetch: async () => {
      asked.resolve();
      await released.promise;
      return new Response();
    },
  });
  afterAll(() => site.stop(true));
  // The server reads the page of a basket at the address in the list, so it never asks the real site.
  const basket = { id: 7, name: "Le Panier", price: 20, url: site.url.href, imageUrl: "" };
  const stored: Record<string, object[]> = { "paniers:list": [basket], "cinema:list": [] };
  const neon = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const query = await request.text();
      const key = Object.keys(stored).find((name) => query.includes(name));
      const row = {
        data: JSON.stringify(key && stored[key]),
        created_at: "2026-01-02T03:04:05.678Z",
        expires_at: "2100-01-01T00:00:00.000Z",
      };
      return Response.json({ rows: key ? [row] : [] });
    },
  });
  afterAll(() => neon.stop(true));
  const { url } = await startServer({
    DATABASE_URL: "postgres://user:password@db.example.com/main",
    NEON_LOCAL_FETCH_ENDPOINT: neon.url.href,
  });
  const callTool = () =>
    fetch(new URL("/mcp", url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_cinema_movies" },
      }),
    });
  await fetch(new URL("/moncine/movies", url));

  // One more than the workers that the server may have.
  const waiting = Array.from({ length: 129 }, () =>
    fetch(new URL("/paniersdeladour/paniers/7", url)),
  );
  await asked.promise;
  const cached = Promise.all([
    Bun.sleep(200).then(() => fetch(new URL("/moncine/movies", url))),
    // A call that comes before every worker waits can still end up behind the others.
    Promise.any([200, 1000, 3000].map((delay) => Bun.sleep(delay).then(callTool))),
  ]);
  // The server waits for a site for 10 seconds.
  const first = await Promise.race([cached, Bun.sleep(6000)]);
  released.resolve();

  expect(first).toBeArrayOfSize(2);
  expect((await cached).map((response) => response.status)).toEqual([200, 200]);
  await Promise.all(waiting);
}, 20_000);
