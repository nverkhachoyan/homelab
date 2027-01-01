import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { Blinds } from "./blinds.js";
import type { Light } from "./lights.js";
import type { Scheduler } from "./schedule.js";
import type { scheduleSchema } from "./server.js";
import type { BlindsCommand, LightCommand, ScheduledBlinds } from "./types.js";

interface BlindsDevice {
  blinds: Pick<Blinds, "id" | "getStatus">;
  scheduler: Pick<Scheduler, "update">;
  control(command: BlindsCommand): Promise<unknown>;
}

interface MatterToolsOptions<Device extends BlindsDevice> {
  blinds: Device[];
  lights: Pick<Light, "id" | "control" | "getStatus">[];
  describe(device: Device): ScheduledBlinds;
  scheduleSchema: typeof scheduleSchema;
}

/** An exact id wins over a name, which is matched regardless of case. */
function findByIdOrName<Item>(
  items: Item[],
  query: string,
  identify: (item: Item) => { id: string; name: string },
  kind: string,
): Item {
  const wanted = query.toLowerCase();
  const found =
    items.find((item) => identify(item).id === query) ??
    items.find((item) => identify(item).name.toLowerCase() === wanted);
  if (found) return found;
  const known = items.map((item) => `${identify(item).name} (${identify(item).id})`).join(", ");
  throw new Error(`Unknown ${kind} "${query}". Available: ${known || "none"}`);
}

const deviceId = (kind: string) =>
  z
    .string()
    .trim()
    .min(1)
    .describe(`The ${kind} id or name (case-insensitive), as listed by get_matter_status.`);

export function createMatterTools<Device extends BlindsDevice>({
  blinds,
  lights,
  describe,
  scheduleSchema,
}: MatterToolsOptions<Device>): McpTool[] {
  const findBlinds = (query: string) =>
    findByIdOrName(blinds, query, (device) => device.blinds.getStatus(), "blind");
  const findLight = (query: string) =>
    findByIdOrName(lights, query, (light) => light.getStatus(), "light");

  return [
    defineTool({
      name: "get_matter_status",
      description: "Get the state of all Matter blinds (with their schedules) and lights.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify({
          blinds: blinds.map(describe),
          lights: lights.map((light) => light.getStatus()),
        });
      },
    }),
    defineTool({
      name: "control_blinds",
      description: "Open, close, stop or move a set of blinds to a position.",
      access: "control",
      inputSchema: z
        .strictObject({
          id: deviceId("blind"),
          action: z.enum(["open", "close", "stop", "position"]),
          openPercent: z
            .int()
            .min(0)
            .max(100)
            .optional()
            .describe("Required for 'position': 0 is fully closed, 100 is fully open."),
        })
        .refine(({ action, openPercent }) => action !== "position" || openPercent !== undefined, {
          message: "openPercent is required when action is 'position'",
          path: ["openPercent"],
        })
        .refine(({ action, openPercent }) => action === "position" || openPercent === undefined, {
          message: "openPercent is only valid when action is 'position'",
          path: ["openPercent"],
        }),
      async run({ id, action, openPercent }) {
        const device = findBlinds(id);
        const command: BlindsCommand =
          action === "position" ? { action, openPercent: openPercent as number } : { action };
        await device.control(command);
        return JSON.stringify(describe(device));
      },
    }),
    defineTool({
      name: "control_light",
      description: "Turn a light on or off, or set its brightness, color or white tone.",
      access: "control",
      inputSchema: z
        .strictObject({
          id: deviceId("light"),
          action: z.enum(["on", "off", "brightness", "color", "white"]),
          brightness: z
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe("Required for 'brightness': percent."),
          hue: z.int().min(0).max(360).optional().describe("Required for 'color': hue in degrees."),
          kelvin: z
            .int()
            .min(1_000)
            .max(20_000)
            .optional()
            .describe("Required for 'white': color temperature."),
        })
        .refine(({ action, brightness }) => action !== "brightness" || brightness !== undefined, {
          message: "brightness is required when action is 'brightness'",
          path: ["brightness"],
        })
        .refine(({ action, brightness }) => action === "brightness" || brightness === undefined, {
          message: "brightness is only valid when action is 'brightness'",
          path: ["brightness"],
        })
        .refine(({ action, hue }) => action !== "color" || hue !== undefined, {
          message: "hue is required when action is 'color'",
          path: ["hue"],
        })
        .refine(({ action, hue }) => action === "color" || hue === undefined, {
          message: "hue is only valid when action is 'color'",
          path: ["hue"],
        })
        .refine(({ action, kelvin }) => action !== "white" || kelvin !== undefined, {
          message: "kelvin is required when action is 'white'",
          path: ["kelvin"],
        })
        .refine(({ action, kelvin }) => action === "white" || kelvin === undefined, {
          message: "kelvin is only valid when action is 'white'",
          path: ["kelvin"],
        }),
      async run({ id, action, brightness, hue, kelvin }) {
        const light = findLight(id);
        let command: LightCommand;
        switch (action) {
          case "brightness":
            command = { action, brightness: brightness as number };
            break;
          case "color":
            command = { action, hue: hue as number };
            break;
          case "white":
            command = { action, kelvin: kelvin as number };
            break;
          default:
            command = { action };
        }
        return JSON.stringify(await light.control(command));
      },
    }),
    defineTool({
      name: "update_blinds_schedule",
      description:
        "Replace the daily schedule of a set of blinds. All existing moves are overwritten.",
      access: "control",
      inputSchema: z.strictObject({
        id: deviceId("blind"),
        enabled: scheduleSchema.shape.enabled.describe("Whether the schedule runs."),
        moves: scheduleSchema.shape.moves.describe(
          "Daily moves at unique local times (HH:MM, 24-hour).",
        ),
      }),
      async run({ id, enabled, moves }) {
        const device = findBlinds(id);
        device.scheduler.update({ enabled, moves });
        return JSON.stringify(describe(device));
      },
    }),
  ];
}
