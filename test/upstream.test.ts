import { describe, expect, test } from "bun:test";

import { Errors } from "typebox/schema";

import { serverUrl, startServer } from "./server";

const TIMEOUT = { timeout: 30_000 };
const url = await serverUrl();
const document = await (await fetch(new URL("/openapi/json", url))).json();

/** The body of a successful `GET`, once it has the shape that the OpenAPI document promises. */
async function get(operation: string, id: number | string = "") {
  const response = await fetch(new URL(operation.replace("{id}", String(id)), url));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toMatch(
    /^public, max-age=300, s-maxage=\d+, stale-while-revalidate=3600$/,
  );
  const body = await response.json();
  const { schema } = document.paths[operation].get.responses["200"].content["application/json"];
  const promised = document.components.schemas[schema.$ref.split("/").at(-1)];
  expect(Errors(promised, body)).toEqual([true, []]);
  expect(body.data).not.toBeEmpty();
  return body.data;
}

describe.each(["/paniersdeladour/paniers/", "/moncine/movies/"])("%s", (list) => {
  test(
    "lists items, and gives the detail of the first one",
    async () => {
      const [first] = await get(list);
      const detail = await get(`${list}{id}`, first.id);
      expect(detail.id).toBe(first.id);
    },
    TIMEOUT,
  );

  test(
    "answers 404 for an unknown item",
    async () => {
      const response = await fetch(new URL(`${list}999999999`, url));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
    TIMEOUT,
  );
});

test(
  "answers and stops in time though the database hangs",
  async () => {
    const database = Bun.serve({
      port: 0,
      idleTimeout: 60,
      fetch: () => new Promise<Response>(() => {}),
    });
    try {
      const server = await startServer({
        DATABASE_URL: "postgres://user:password@db.example.com/main",
        NEON_LOCAL_FETCH_ENDPOINT: `http://localhost:${database.port}`,
      });
      expect((await fetch(new URL("/moncine/movies/", server.url))).status).toBe(200);

      const stopping = performance.now();
      expect(await server.stop()).toBe(0);
      expect(performance.now() - stopping).toBeLessThan(10_000);
    } finally {
      await database.stop(true);
    }
  },
  TIMEOUT,
);
