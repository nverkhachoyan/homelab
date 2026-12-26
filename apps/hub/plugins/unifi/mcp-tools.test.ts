import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "../../server/sdk.js";
import { createNetworkTools } from "./mcp-tools.js";
import type { NetworkStatus } from "./types.js";

const status: NetworkStatus = { online: true, internetUp: true, latencyMs: 12, totalClients: 30 };

test("get_network_status takes no arguments and returns the status as JSON", async () => {
  const [tool, ...rest] = createNetworkTools({ getStatus: async () => status });
  assert.equal(rest.length, 0);
  assert.equal(tool.name, "get_network_status");

  const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.properties, {});
  assert.equal(schema.required, undefined);

  assert.deepEqual(JSON.parse(await tool.run({})), status);
});
