import { expect, spyOn, test } from "bun:test";

import app from "../src";
import * as telemetry from "../src/telemetry";

test.each([
  ["/", 302],
  ["/mcp/", 405],
  ["/nope", 404],
])("records the status sent for GET %s", async (path, status) => {
  const track = spyOn(telemetry, "track");
  try {
    const response = await app.handle(new Request(new URL(path, "http://test.local")));
    await Bun.sleep(5);

    expect(response.status).toBe(status);
    expect(track.mock.calls).toEqual([
      ["api_request", expect.objectContaining({ path, status_code: status }), "anonymous"],
    ]);
  } finally {
    track.mockRestore();
  }
});
