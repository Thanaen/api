import { describe, expect, test } from "bun:test";

import app from "../src";

// Runs in process by default. Set API_URL to run the same checks against a
// deployed server, such as the compiled binary or its container.
const apiUrl = process.env.API_URL;

async function request(path: string, init?: RequestInit): Promise<Response> {
  if (apiUrl) return fetch(new URL(path, apiUrl), { redirect: "manual", ...init });
  // autoHead() registers its routes asynchronously.
  await app.modules;
  return app.handle(new Request(new URL(path, "http://test.local"), init));
}

describe("app", () => {
  test("redirects the root to the website", async () => {
    const response = await request("/");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://thanaen.dev");
  });

  test("answers HEAD like GET, without a body", async () => {
    const response = await request("/openapi/json", { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe("");
  });

  test("answers unknown routes with the NOT_FOUND text body", async () => {
    const response = await request("/nope");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("NOT_FOUND");
  });

  test("describes invalid parameters in the 422 body", async () => {
    const response = await request("/paniersdeladour/paniers/abc");
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      type: "validation",
      on: "params",
      found: { id: "abc" },
    });
  });

  test("lets any website read the REST API", async () => {
    const preflight = await request("/moncine/movies/", { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-headers")).toBe("*");

    const response = await request("/openapi/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("vary")).toBeNull();
  });

  test("documents exactly the public operations", async () => {
    const response = await request("/openapi/json");
    const document = await response.json();
    expect(document.openapi).toBe("3.0.3");

    const operations = Object.entries<Record<string, { operationId: string }>>(
      document.paths,
    ).flatMap(([path, methods]) =>
      Object.entries(methods).map(
        ([method, { operationId }]) => `${method} ${path} ${operationId}`,
      ),
    );
    expect(operations.sort()).toEqual([
      "get /moncine/movies/ listCinemaMovies",
      "get /moncine/movies/{id} getCinemaMovieById",
      "get /paniersdeladour/paniers/ listPaniers",
      "get /paniersdeladour/paniers/{id} getPanierById",
    ]);
  });

  test("doesn't parse the body of other MCP methods", async () => {
    const response = await request("/mcp", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(response.status).toBe(405);
  });

  test("passes the raw request body to the MCP handler", async () => {
    const response = await request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("get_cinema_movie_detail");
  });
});
