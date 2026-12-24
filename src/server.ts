import app from "./index";
import { posthog } from "./posthog";

app.listen(
  {
    port: process.env.PORT ?? 3000,
    // Bun drops connections after 10 seconds by default. An uncached request can chain
    // two upstream fetches of up to 10 seconds each.
    idleTimeout: 60,
  },
  ({ url }) => {
    console.log(`Elysia is running at ${url}`);
  },
);

// Vercel sends SIGTERM before it scales an instance down, then waits 30 seconds. As PID 1
// in the container, the process would ignore the signal without a handler.
process.once("SIGTERM", async () => {
  try {
    await app.stop();
    await posthog?.shutdown(5_000);
  } finally {
    process.exit(0);
  }
});
