import assert from "node:assert/strict";
import { test } from "node:test";
import { type McpTool, z } from "../../server/sdk.js";
import { createMatterTools } from "./mcp-tools.js";
import { scheduleSchema } from "./server.js";
import type { BlindsCommand, BlindsSchedule, LightCommand } from "./types.js";

function setup() {
  const calls: unknown[] = [];
  const status = {
    id: "1-1",
    name: "Bedroom Blinds",
    online: true,
    openPercent: 50,
    targetPercent: 50,
    moving: false,
    batteryPercent: 90,
  };
  const lightStatus = {
    id: "2-1",
    name: "Desk Lamp",
    online: true,
    on: false,
    brightness: 50,
    hasColor: true,
    hue: null,
    kelvin: 2700,
    kelvinRange: null,
  };
  const device = {
    blinds: {
      id: status.id,
      getStatus: () => status,
      control: async (command: BlindsCommand) => {
        calls.push(["blinds", command]);
        return status;
      },
    },
    scheduler: {
      update: (schedule: BlindsSchedule) => {
        calls.push(["schedule", schedule]);
      },
    },
  };
  const light = {
    id: lightStatus.id,
    getStatus: () => lightStatus,
    control: async (command: LightCommand) => {
      calls.push(["light", command]);
      return lightStatus;
    },
  };
  const tools = createMatterTools({
    blinds: [device],
    lights: [light],
    describe: () => ({ ...status, schedule: { enabled: false, moves: [] }, nextMove: null }),
    scheduleSchema,
  });
  const call = async (name: string, args: unknown) => {
    const tool = tools.find((candidate) => candidate.name === name) as McpTool;
    return JSON.parse(await tool.run(tool.inputSchema.parse(args)));
  };
  const accepts = (name: string, args: unknown) =>
    (tools.find((candidate) => candidate.name === name) as McpTool).inputSchema.safeParse(args)
      .success;
  return { tools, calls, call, accepts };
}

test("describes every tool as a JSON object schema", () => {
  const { tools } = setup();
  assert.equal(tools.length, 4);
  for (const tool of tools) {
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
    assert.equal(schema.type, "object");
    assert.ok(schema.properties);
  }
});

test("requires the value that belongs to an action", () => {
  const { accepts } = setup();
  for (const [name, args, valid] of [
    ["control_blinds", { id: "1-1", action: "open" }, true],
    ["control_blinds", { id: "1-1", action: "position" }, false],
    ["control_blinds", { id: "1-1", action: "position", openPercent: 101 }, false],
    ["control_light", { id: "2-1", action: "on" }, true],
    ["control_light", { id: "2-1", action: "brightness" }, false],
    ["control_light", { id: "2-1", action: "color" }, false],
    ["control_light", { id: "2-1", action: "white" }, false],
    ["control_light", { id: "2-1", action: "white", kelvin: 500 }, false],
    [
      "update_blinds_schedule",
      {
        id: "1-1",
        enabled: true,
        moves: [
          { at: "07:00", openPercent: 100 },
          { at: "07:00", openPercent: 0 },
        ],
      },
      false,
    ],
  ] as const) {
    assert.equal(accepts(name, args), valid, `${name} ${JSON.stringify(args)}`);
  }
});

test("returns the status of all devices", async () => {
  const { call } = setup();
  const result = await call("get_matter_status", {});
  assert.equal(result.blinds[0].id, "1-1");
  assert.equal(result.lights[0].id, "2-1");
});

test("finds devices by id or name and dispatches to them", async () => {
  const { call, calls } = setup();
  await call("control_blinds", { id: "1-1", action: "close" });
  await call("control_blinds", { id: "bedroom blinds", action: "position", openPercent: 30 });
  await call("control_light", { id: "2-1", action: "off" });
  await call("control_light", { id: "DESK LAMP", action: "color", hue: 120 });
  const moves = [{ at: "07:00", openPercent: 100 }];
  await call("update_blinds_schedule", { id: "Bedroom Blinds", enabled: true, moves });
  assert.deepEqual(calls, [
    ["blinds", { action: "close" }],
    ["blinds", { action: "position", openPercent: 30 }],
    ["light", { action: "off" }],
    ["light", { action: "color", hue: 120 }],
    ["schedule", { enabled: true, moves }],
  ]);
});

test("rejects unknown devices", async () => {
  const { call, calls } = setup();
  await assert.rejects(call("control_blinds", { id: "attic", action: "open" }), /Unknown blind/);
  await assert.rejects(call("control_light", { id: "attic", action: "on" }), /Unknown light/);
  await assert.rejects(
    call("update_blinds_schedule", { id: "attic", enabled: false, moves: [] }),
    /Unknown blind/,
  );
  assert.deepEqual(calls, []);
});
