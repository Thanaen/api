import { afterEach, describe, expect, test } from "bun:test";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { serverUrl } from "./server";

const endpoint = new URL("/mcp/", await serverUrl());

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

function createClient(modern: boolean, origin?: string) {
  const responses: Response[] = [];
  const client = new Client(
    { name: modern ? "modern-test" : "legacy-test", version: "1.0.0" },
    modern ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : undefined,
  );
  clients.push(client);

  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: (url, init) => {
      const request = new Request(url, init);
      if (origin) request.headers.set("origin", origin);
      return fetch(request).then((response) => {
        responses.push(response.clone());
        return response;
      });
    },
  });

  return { client, transport, responses };
}

describe("MCP transport", () => {
  test("serves protocol 2026-07-28 without a session", async () => {
    const { client, transport } = createClient(true);
    await client.connect(transport);

    const result = await client.listTools();

    expect(result.tools.map((tool) => tool.name)).toEqual([
      "list_paniers",
      "get_panier_detail",
      "list_cinema_movies",
      "get_cinema_movie_detail",
    ]);
    expect(result.ttlMs).toBe(300_000);
    expect(result.cacheScope).toBe("public");
  });

  test("doesn't advertise tool list changes", async () => {
    const { client, transport } = createClient(true);
    await client.connect(transport);

    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false);
  });

  test("ends notification streams at once with a completion result", async () => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "subscriptions/listen",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "subscriptions/listen",
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    expect(response.status).toBe(200);

    // Reading the whole body only finishes if the server closes the stream.
    const messages = (await response.text())
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)));
    expect(messages).toMatchObject([
      { method: "notifications/subscriptions/acknowledged", params: { notifications: {} } },
      { id: 7, result: { resultType: "complete" } },
    ]);
  });

  test("serves legacy protocol clients without a session", async () => {
    const { client, transport, responses } = createClient(false);
    await client.connect(transport);

    const result = await client.listTools();

    expect(result.tools.map((tool) => tool.name)).toEqual([
      "list_paniers",
      "get_panier_detail",
      "list_cinema_movies",
      "get_cinema_movie_detail",
    ]);
    expect(responses.every((response) => !response.headers.has("mcp-session-id"))).toBe(true);
  });

  test("refuses bodies of more than 256 KiB", async () => {
    const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}';
    const post = (body: BodyInit) =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          origin: "https://thanaen.dev",
        },
        body,
      });

    expect((await post(ping.padEnd(262_144))).status).toBe(200);
    const refused = await post(ping.padEnd(262_145));
    expect(refused.status).toBe(413);
    expect(refused.headers.get("access-control-allow-origin")).toBe("https://thanaen.dev");
    expect(await refused.json()).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000 },
    });
    // Without a declared length, the server has to count.
    expect((await post(new Blob([ping.padEnd(262_145)]).stream())).status).toBe(413);
  });

  test.each(["GET", "DELETE"])("rejects session-oriented %s requests", async (method) => {
    const response = await fetch(endpoint, { method });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  test("accepts a modern browser CORS preflight", async () => {
    const response = await fetch(endpoint, {
      method: "OPTIONS",
      headers: {
        origin: "https://thanaen.dev",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,mcp-protocol-version,mcp-method,mcp-name",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://thanaen.dev");
    expect(response.headers.get("access-control-allow-headers")).toContain("mcp-method");
    expect(response.headers.get("access-control-allow-headers")).toContain("mcp-name");
    expect(response.headers.get("vary")).toContain("Origin");
  });

  test("rejects untrusted browser origins", async () => {
    const preflight = await fetch(endpoint, {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,mcp-protocol-version,mcp-method,mcp-name",
      },
    });

    expect(preflight.status).toBe(403);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();

    const { client, transport } = createClient(true, "https://evil.example");
    let rejection: unknown;

    try {
      await client.connect(transport);
    } catch (error) {
      rejection = error;
    }

    expect(rejection).toBeInstanceOf(Error);
  });

  test.each([
    "https://thanaen.dev/path",
    "https://thanaen.dev?query=value",
    "https://thanaen.dev#fragment",
    "https://user:password@thanaen.dev",
    "null",
    "",
  ])("rejects malformed browser origin %s", async (origin) => {
    const response = await fetch(endpoint, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
      },
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();

    const post = await fetch(endpoint, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: {} }),
    });

    expect(post.status).toBe(403);
    expect(post.headers.get("access-control-allow-origin")).toBeNull();
  });
});
