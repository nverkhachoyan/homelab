import assert from "node:assert/strict";
import { test } from "node:test";
import { type McpTool, z } from "../../server/sdk.js";
import { createThermostatTools } from "./mcp-tools.js";
import type { ThermostatControlRequest, ThermostatStatus } from "./types.js";

function setup() {
  const requests: ThermostatControlRequest[] = [];
  const status: ThermostatStatus = {
    online: true,
    name: "Thermostat",
    currentTempF: 70,
    targetTempF: 68,
    mode: "heat",
    action: "idle",
  };
  const tools = createThermostatTools({
    getStatus: () => status,
    control: async (request) => {
      requests.push(request);
      return status;
    },
  });
  const [get, set] = tools as [McpTool, McpTool];
  return { tools, get, set, requests, status };
}

test("describes every tool as a JSON object schema", () => {
  const { tools } = setup();
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["get_thermostat", "set_thermostat"],
  );
  for (const tool of tools) {
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
    assert.equal(schema.type, "object");
    assert.ok(schema.properties);
  }
});

test("accepts only a mode, an in-range target, or both", () => {
  const { set } = setup();
  for (const [args, valid] of [
    [{ mode: "off" }, true],
    [{ targetTempF: 72 }, true],
    [{ mode: "cool", targetTempF: 75 }, true],
    [{}, false],
    [{ mode: "dry" }, false],
    [{ targetTempF: 49 }, false],
    [{ targetTempF: 91 }, false],
  ] as const) {
    assert.equal(set.inputSchema.safeParse(args).success, valid, JSON.stringify(args));
  }
});

test("reads and controls the thermostat", async () => {
  const { get, set, requests, status } = setup();
  assert.deepEqual(JSON.parse(await get.run({})), status);
  assert.deepEqual(JSON.parse(await set.run({ targetTempF: 72 })), status);
  assert.deepEqual(requests, [{ mode: undefined, targetTempF: 72 }]);
});
