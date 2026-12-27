import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "../../server/sdk.js";
import { createSolarTools } from "./mcp-tools.js";
import type { SolarStatus } from "./types.js";

const status: SolarStatus = {
  online: true,
  productionKw: 3.2,
  todayKwh: 12.5,
  lifetimeKwh: 4200,
  houseMeterKw: -1.4,
  consumptionKw: 1.8,
  todayConsumedKwh: 14.2,
  todayNetGridKwh: 1.7,
  panelCount: 20,
  activePanels: 19,
};

test("get_solar_status takes no arguments and returns the status as JSON", async () => {
  const [tool, ...rest] = createSolarTools({ getStatus: () => status });
  assert.equal(rest.length, 0);
  assert.equal(tool.name, "get_solar_status");

  const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.properties, {});
  assert.equal(schema.required, undefined);

  assert.deepEqual(JSON.parse(await tool.run({})), status);
});
