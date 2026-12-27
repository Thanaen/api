import { afterAll } from "bun:test";

/**
 * The address of the server under test: `API_URL` if it is set, else a server started
 * from the built executable.
 */
export async function serverUrl(): Promise<string> {
  return process.env.API_URL ?? (await startServer()).url;
}

/** Starts the built executable with `env` and no other setting. It stops after the tests of the file. */
export async function startServer(env: Record<string, string> = {}) {
  const server = Bun.spawn([process.env.API_BINARY ?? "dist/server"], {
    env: { PORT: "0", ...env },
    stdout: "ignore",
    stderr: "pipe",
  });
  const stop = async () => {
    server.kill("SIGTERM");
    return await server.exited;
  };
  afterAll(stop);

  let output = "";
  const decoder = new TextDecoder();
  for await (const chunk of server.stderr) {
    output += decoder.decode(chunk, { stream: true });
    const port = /Listening on port (\d+)\n/.exec(output)?.[1];
    if (port) return { url: `http://localhost:${port}`, stop };
  }
  throw new Error(`The server stopped with code ${await server.exited}: ${output}`);
}
