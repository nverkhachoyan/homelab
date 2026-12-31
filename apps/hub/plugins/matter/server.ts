import { HTTPException } from "hono/http-exception";
import { definePlugin, readBody, upstream, z } from "../../server/sdk.js";
import { Blinds } from "./blinds.js";
import { Light } from "./lights.js";
import { createMatterClient, OFFLINE_GRACE_MS } from "./matter-client.js";
import { createMatterTools } from "./mcp-tools.js";
import { Scheduler } from "./schedule.js";
import type { BlindsCommand, MatterOverview, ScheduledBlinds } from "./types.js";

const BLINDS_REFRESH_MS = 5 * 60_000;
const LIGHTS_REFRESH_MS = 30_000;
const LIGHTS_RECONCILE_MS = 5 * 60_000;
const SCHEDULE_INTERVAL_MS = 30_000;
const MAX_MOVES = 12;

const openPercent = z.int().min(0).max(100);

export const commandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["open", "close", "stop"]) }),
  z.strictObject({ action: z.literal("position"), openPercent }),
]);

export const lightCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["on", "off"]) }),
  z.strictObject({ action: z.literal("brightness"), brightness: z.int().min(1).max(100) }),
  z.strictObject({ action: z.literal("color"), hue: z.int().min(0).max(360) }),
  z.strictObject({ action: z.literal("white"), kelvin: z.int().min(1_000).max(20_000) }),
]);

export const scheduleSchema = z.strictObject({
  enabled: z.boolean(),
  moves: z
    .array(
      z.strictObject({
        at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 19:00"),
        openPercent,
      }),
    )
    .max(MAX_MOVES)
    .refine((moves) => new Set(moves.map(({ at }) => at)).size === moves.length, {
      message: "Each time can be used only once",
    }),
});

const deviceList = z
  .array(
    z.strictObject({
      name: z.string(),
      nodeId: z.int().positive(),
      endpoint: z.int().positive().default(1),
    }),
  )
  .default([]);

function describeMove(name: string, openPercent: number): string {
  if (openPercent === 0) return `${name} blinds closed`;
  return openPercent === 100 ? `${name} blinds opened` : `${name} blinds set to ${openPercent}%`;
}

function toPercent(command: Exclude<BlindsCommand, { action: "stop" }>): number {
  if (command.action === "position") return command.openPercent;
  return command.action === "open" ? 100 : 0;
}

export default definePlugin({
  settings: z.strictObject({
    url: z.url({ protocol: /^wss?$/ }),
    blinds: deviceList,
    lights: deviceList,
  }),

  setup({ settings, every, events, log, store, recordActivity }) {
    const changed = () => events.emit("invalidate", { topic: "matter" });
    /** Also reports a failed change, as it may have got part of the way. */
    const reporting = <T>(change: Promise<T>) => change.finally(changed);
    const client = createMatterClient(settings.url, { log });
    const devices = settings.blinds.map((device) => {
      const blinds = new Blinds({ ...device, client, log });
      const scheduler = new Scheduler({
        name: device.name,
        store: store(`schedule-${blinds.id}`),
        log,
        moveTo: (openPercent) =>
          reporting(
            blinds.control({ action: "position", openPercent }).then(() => {
              recordActivity({
                category: "home",
                title: describeMove(device.name, openPercent),
                detail: "On schedule",
                tone: "muted",
              });
            }),
          ),
      });
      every(BLINDS_REFRESH_MS, () => (client.isConnecting() ? undefined : blinds.refresh()));
      every(SCHEDULE_INTERVAL_MS, () => scheduler.check());
      /** Moves them for a person, whose choice a late scheduled move must not undo. */
      const control = async (command: BlindsCommand) => {
        await blinds.control(command);
        if (command.action !== "stop" && scheduler.dropFailed()) {
          events.emit("invalidate", { topic: "status" });
        }
      };
      return { nodeId: device.nodeId, blinds, scheduler, control };
    });
    type Device = (typeof devices)[number];
    const lights = settings.lights.map((device) => {
      const light = new Light({ ...device, client, log });
      // Polling is only needed while nothing is pushed, apart from a slow safety net.
      every(LIGHTS_REFRESH_MS, () =>
        client.isListening() || client.isConnecting() ? undefined : light.refresh(),
      );
      every(LIGHTS_RECONCILE_MS, () => (client.isListening() ? light.refresh() : undefined));
      return { nodeId: device.nodeId, light };
    });

    client.subscribe(({ nodeId, attributes = {}, available }) => {
      const isOurs = [...devices, ...lights].some((device) => device.nodeId === nodeId);
      for (const device of devices) {
        if (device.nodeId === nodeId) device.blinds.applyAttributes(attributes, available);
      }
      for (const device of lights) {
        if (device.nodeId === nodeId) device.light.applyAttributes(attributes, available);
      }
      if (isOurs) changed();
    });
    client.start();

    const describe = ({ blinds, scheduler }: Device): ScheduledBlinds => ({
      ...blinds.getStatus(),
      schedule: scheduler.get(),
      nextMove: scheduler.getNext(),
    });
    const findDevice = (id: string) => {
      const device = devices.find(({ blinds }) => blinds.id === id);
      if (!device) throw new HTTPException(404, { message: "There are no blinds with this id" });
      return device;
    };

    const tools = createMatterTools({
      blinds: devices,
      lights: lights.map(({ light }) => light),
      describe,
      scheduleSchema,
    });

    return {
      tools: tools.map((tool) =>
        tool.name === "get_matter_status"
          ? tool
          : { ...tool, run: (args: unknown) => reporting(tool.run(args)) },
      ),
      routes(app) {
        app.get("/status", (c) => {
          const overview: MatterOverview = {
            blinds: devices.map(describe),
            lights: lights.map(({ light }) => light.getStatus()),
          };
          return c.json(overview);
        });
        app.post("/blinds/:id", async (c) => {
          const device = findDevice(c.req.param("id"));
          const command = await readBody(c, commandSchema);
          await upstream(() => reporting(device.control(command)));
          recordActivity({
            category: "home",
            title:
              command.action === "stop"
                ? `${device.blinds.getStatus().name} blinds stopped`
                : describeMove(device.blinds.getStatus().name, toPercent(command)),
            detail: "From the app",
            tone: "muted",
          });
          return c.json(describe(device));
        });
        app.post("/lights/:id", async (c) => {
          const light = lights.find(({ light }) => light.id === c.req.param("id"))?.light;
          if (!light) throw new HTTPException(404, { message: "There is no light with this id" });
          const command = await readBody(c, lightCommandSchema);
          const result = await upstream(() => reporting(light.control(command)));
          const actionText =
            command.action === "brightness"
              ? `set to ${command.brightness}%`
              : command.action === "color"
                ? "color changed"
                : command.action === "white"
                  ? "white tone changed"
                  : `turned ${command.action}`;
          recordActivity({
            category: "home",
            title: `${result.name} ${actionText}`,
            detail: "From the app",
            tone: command.action === "off" ? "muted" : "ok",
          });
          return c.json(result);
        });
        app.patch("/blinds/:id/schedule", async (c) => {
          const device = findDevice(c.req.param("id"));
          device.scheduler.update(await readBody(c, scheduleSchema));
          changed();
          return c.json(describe(device));
        });
      },
      alerts: () => {
        const since = client.getDisconnectedSince();
        // Without the server every device is unreachable, so say that once instead.
        const serverLost = since !== null && Date.now() - since >= OFFLINE_GRACE_MS;
        return [
          ...(serverLost ? ["The Matter server is unreachable."] : []),
          ...devices.flatMap(({ blinds, scheduler }) => [
            ...blinds.getAlerts({ includeUnreachable: !serverLost }),
            ...scheduler.getAlerts(),
          ]),
          ...(serverLost ? [] : lights.flatMap(({ light }) => light.getAlerts())),
        ];
      },
      stop: () => {
        for (const { blinds } of devices) blinds.stop();
        client.close();
      },
    };
  },
});
