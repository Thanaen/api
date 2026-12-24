import app from "./index";

app.listen({ port: process.env.PORT ?? 3000, hostname: "0.0.0.0" }, ({ hostname, port }) => {
  console.log(`Elysia is running at ${hostname}:${port}`);
});

// Vercel sends SIGTERM before it scales an instance down. As PID 1 in the
// container, the process would ignore the signal without a handler.
process.once("SIGTERM", async () => {
  await app.stop();
  process.exit(0);
});
