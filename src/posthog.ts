import { PostHog } from "posthog-node";

const apiKey = process.env.POSTHOG_API_KEY;

export const posthog = apiKey
  ? new PostHog(apiKey, {
      host: process.env.POSTHOG_HOST,
      // Send each event at once: a streamed MCP response can end after the flush that
      // follows a request, so its last events have no later flush to wait for.
      flushAt: 1,
      flushInterval: 0,
    })
  : null;
