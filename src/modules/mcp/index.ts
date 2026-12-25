import {
  createMcpHandler,
  localhostAllowedOrigins,
  McpServer,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { Elysia } from "elysia";

import { registerCinemaTools } from "../cinema/mcp-tools";
import { registerPanierTools } from "../paniers/mcp-tools";

function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "thanaen-api",
      version: "1.0.0",
    },
    {
      // The tools are fixed at build time. The SDK advertises list-change notifications
      // by default, and clients then hold a stream open to wait for them.
      capabilities: { tools: { listChanged: false } },
      cacheHints: {
        "server/discover": { ttlMs: 300_000, cacheScope: "public" },
        "tools/list": { ttlMs: 300_000, cacheScope: "public" },
      },
    },
  );

  registerPanierTools(server);
  registerCinemaTools(server);

  return server;
}

const createHandler = () => createMcpHandler(createMcpServer, { legacy: "stateless" });
const mcpHandler = createHandler();

async function handleMcpPost(request: Request): Promise<Response> {
  // The SDK checks that this header matches the body.
  if (request.headers.get("mcp-method") !== "subscriptions/listen") {
    return mcpHandler.fetch(request);
  }

  // There is nothing to notify, and an open stream runs until Vercel's 300 second
  // timeout. Closing the handler ends its streams with the completion result the
  // protocol defines. This request gets its own handler so no other one is affected.
  const handler = createHandler();
  const response = await handler.fetch(request);
  await handler.close();
  return response;
}

const allowedOriginHostnames = [
  ...localhostAllowedOrigins(),
  "api.thanaen.dev",
  "thanaen.dev",
  "www.thanaen.dev",
];

function malformedOriginResponse(request: Request): Response | undefined {
  const origin = request.headers.get("origin");
  if (origin === null) return;

  try {
    const parsed = new URL(origin);
    const isHttpOrigin = parsed.protocol === "http:" || parsed.protocol === "https:";

    // Browser Origin headers contain only the canonical serialized origin:
    // scheme, host, and optional non-default port. Paths, credentials, query
    // strings, fragments, and opaque origins are invalid here.
    if (isHttpOrigin && parsed.origin === origin) return;
  } catch {
    // The response below handles unparsable origins as well.
  }

  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32000, message: "Invalid Origin header" },
      id: null,
    },
    { status: 403 },
  );
}

// Elysia's `.headers()` would add these to every route of the app, not only to MCP.
const corsHeaders = {
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "Content-Type, mcp-protocol-version, mcp-method, mcp-name",
  "access-control-expose-headers": "mcp-protocol-version",
  vary: "Origin",
};

async function handleWithValidatedOrigin(
  request: Request,
  handler: () => Response | Promise<Response>,
): Promise<Response> {
  const rejected =
    malformedOriginResponse(request) ?? originValidationResponse(request, allowedOriginHostnames);
  const response = rejected ?? (await handler());

  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders)) headers.set(name, value);
  const origin = request.headers.get("origin");
  if (origin !== null && !rejected) headers.set("access-control-allow-origin", origin);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const mcp = new Elysia({ name: "mcp", prefix: "/mcp" })
  // The MCP handler reads the raw body itself, so Elysia must not consume it first.
  .guard({ parse: "none" })
  .options("/", { detail: { hide: true } }, ({ request }) =>
    handleWithValidatedOrigin(request, () => new Response(null, { status: 204 })),
  )
  .get("/", { detail: { hide: true } }, ({ request }) =>
    handleWithValidatedOrigin(
      request,
      () => new Response(null, { status: 405, headers: { allow: "POST, OPTIONS" } }),
    ),
  )
  .delete("/", { detail: { hide: true } }, ({ request }) =>
    handleWithValidatedOrigin(
      request,
      () => new Response(null, { status: 405, headers: { allow: "POST, OPTIONS" } }),
    ),
  )
  .post("/", { detail: { hide: true } }, ({ request }) =>
    handleWithValidatedOrigin(request, () => handleMcpPost(request)),
  );
