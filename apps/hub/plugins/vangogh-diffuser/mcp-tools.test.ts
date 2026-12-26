import assert from "node:assert/strict";
import { test } from "node:test";
import { type McpTool, z } from "../../server/sdk.js";
import { createDiffuserTools } from "./mcp-tools.js";
import type { DiffuserCommandRequest, DiffuserStatus, ScentAutomationConfig } from "./types.js";

const status: DiffuserStatus = {
  online: true,
  bridgeOnline: true,
  name: "Diffuser",
  power: null,
  fan: null,
  oilPercent: 80,
  isLowOnOil: false,
  burstActive: false,
  burstEndsAt: null,
};

const config: ScentAutomationConfig = {
  enabled: true,
  burstSeconds: 180,
  cooldownMinutes: 45,
  respectQuietHours: true,
  lastTriggeredAt: null,
  lastTriggerReason: null,
};

function setup() {
  const commands: DiffuserCommandRequest[] = [];
  const tools = createDiffuserTools(
    {
      getStatus: () => status,
      sendCommand: (command) => {
        commands.push(command);
        return "command-1";
      },
    },
    { get: () => config },
  );
  const [get, burst] = tools as [McpTool, McpTool];
  return { tools, get, burst, commands };
}

test("describes every tool as a JSON object schema", () => {
  const { tools } = setup();
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["get_diffuser", "trigger_scent_burst"],
  );
  for (const tool of tools) {
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
    assert.equal(schema.type, "object");
    assert.ok(schema.properties);
  }
});

test("accepts only whole, in-range burst durations", () => {
  const { burst } = setup();
  for (const [args, valid] of [
    [{}, true],
    [{ durationSeconds: 30 }, true],
    [{ durationSeconds: 1800 }, true],
    [{ durationSeconds: 29 }, false],
    [{ durationSeconds: 1801 }, false],
    [{ durationSeconds: 60.5 }, false],
  ] as const) {
    assert.equal(burst.inputSchema.safeParse(args).success, valid, JSON.stringify(args));
  }
});

test("returns the status and sends bursts", async () => {
  const { get, burst, commands } = setup();
  assert.deepEqual(JSON.parse(await get.run({})), { diffuser: status, automation: config });
  assert.deepEqual(JSON.parse(await burst.run({ durationSeconds: 60 })), { id: "command-1" });
  await burst.run({});
  assert.deepEqual(commands, [
    { action: "burst", durationSeconds: 60 },
    { action: "burst", durationSeconds: undefined },
  ]);
});
