import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { z } from "../../server/sdk.js";
import { createMediaTools } from "./mcp-tools.js";
import type { MediaStatus } from "./types.js";

const status: MediaStatus = {
  jellyfin: {
    online: true,
    movieCount: 3,
    seriesCount: 2,
    episodeCount: 20,
    activeSessions: [],
  },
  realDebrid: null,
};

function setup(t: TestContext) {
  const getStatus = t.mock.fn(async () => status);
  const scanLibrary = t.mock.fn(async () => {});
  const tools = createMediaTools({ getStatus, scanLibrary });
  const find = (name: string) => {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool, `missing tool ${name}`);
    return tool;
  };
  return { tools, find, getStatus, scanLibrary };
}

test("media tools take no arguments", (t) => {
  const { tools } = setup(t);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["get_media_status", "scan_jellyfin_library"],
  );
  for (const tool of tools) {
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
    assert.equal(schema.type, "object");
    assert.deepEqual(schema.properties, {});
    assert.equal(schema.required, undefined);
  }
});

test("get_media_status returns the status as JSON without scanning", async (t) => {
  const { find, scanLibrary } = setup(t);
  assert.deepEqual(JSON.parse(await find("get_media_status").run({})), status);
  assert.equal(scanLibrary.mock.callCount(), 0);
});

test("scan_jellyfin_library starts a scan", async (t) => {
  const { find, scanLibrary } = setup(t);
  assert.equal(await find("scan_jellyfin_library").run({}), "Library scan started.");
  assert.equal(scanLibrary.mock.callCount(), 1);
});

test("scan_jellyfin_library propagates Jellyfin failures", async (t) => {
  const { find, scanLibrary } = setup(t);
  scanLibrary.mock.mockImplementation(async () => {
    throw new Error("Jellyfin returned HTTP 503");
  });
  await assert.rejects(find("scan_jellyfin_library").run({}), /Jellyfin returned HTTP 503/);
});
