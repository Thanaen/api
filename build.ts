import { aot } from "elysia/plugin/aot/bun";

// Two ahead-of-time steps: Elysia's plugin generates the route handlers and
// validators, then Bun compiles everything to machine code. The plugin loads
// src/index.ts to find the routes, so that file must not start the server.
await Bun.build({
  entrypoints: ["src/server.ts"],
  target: "bun",
  compile: { outfile: "dist/server", aot: true },
  plugins: [aot("src/index.ts", { target: "bun" })],
});
