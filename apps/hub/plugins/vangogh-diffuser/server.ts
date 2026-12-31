import { definePlugin, readBody, upstream, z } from "../../server/sdk.js";
import { Diffuser, formatSpray } from "./diffuser.js";
import { createDiffuserTools } from "./mcp-tools.js";
import { OilReminder } from "./oil-reminder.js";
import { ScentAutomation } from "./scent-automation.js";
import type { DiffuserOverview } from "./types.js";

const OIL_CHECK_INTERVAL_MS = 5 * 60_000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const timeSchema = z.string().regex(TIME_RE, "Time must be HH:MM");

const scheduleSchema = z.strictObject({
  enabled: z.boolean(),
  days: z.array(z.int().min(0).max(6)).max(7),
  start: timeSchema,
  end: timeSchema,
  grade: z.int().min(1).max(20),
});

export const settingsSchema = z
  .strictObject({
    fan: z.boolean(),
    childLock: z.boolean(),
    deviceMode: z.enum(["24h", "schedule"]),
    grade: z.int().min(1).max(20),
    schedules: z.array(scheduleSchema).max(5),
    syncClock: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one diffuser setting is required",
  });

const commandSchema = z
  .strictObject({
    action: z.enum(["on", "off", "burst", "refresh", "configure"]),
    durationSeconds: z.number().positive().optional(),
    settings: settingsSchema.optional(),
  })
  .refine((value) => value.action !== "configure" || value.settings !== undefined, {
    message: "settings are required for configure",
  });

const automationSchema = z
  .strictObject({
    enabled: z.boolean(),
    burstSeconds: z.int().min(30).max(1800),
    cooldownMinutes: z.int().min(5).max(720),
    stopWhenHvacStops: z.boolean(),
    activeHoursEnabled: z.boolean(),
    activeHoursStart: timeSchema,
    activeHoursEnd: timeSchema,
  })
  .partial();

export default definePlugin({
  settings: z.strictObject({ name: z.string().default("Diffuser") }),

  setup({ settings, mqtt, log, store, events, every, notify, recordActivity, invalidate }) {
    const automation = new ScentAutomation(store("automation"));
    const diffuser = new Diffuser({
      name: settings.name,
      mqtt,
      automation,
      log,
      onChange: invalidate,
      recordActivity,
    });
    const oilReminder = new OilReminder({
      store: store("oil"),
      getStatus: () => diffuser.getStatus(),
      speak: (message) => notify({ mode: "speak", message }),
    });

    events.on("hvac-started", ({ action }) => diffuser.handleHvacStarted(action));
    events.on("hvac-stopped", ({ action }) => diffuser.handleHvacStopped(action));
    every(OIL_CHECK_INTERVAL_MS, () => oilReminder.check());

    return {
      tools: createDiffuserTools(diffuser, automation),
      routes(app) {
        app.get("/status", (c) => {
          const overview: DiffuserOverview = {
            diffuser: diffuser.getStatus(),
            automation: automation.get(),
            warnings: diffuser.getWarnings(),
          };
          return c.json(overview);
        });
        app.post("/command", async (c) => {
          const command = await readBody(c, commandSchema);
          const id = await upstream(() => diffuser.sendCommand(command));
          if (command.action !== "refresh") {
            recordActivity({
              category: "home",
              title:
                command.action === "burst"
                  ? `Scent sprayed for ${formatSpray(command.durationSeconds ?? 60)}`
                  : command.action === "configure"
                    ? "Diffuser settings updated"
                    : `Scent turned ${command.action}`,
              detail: "From the app",
              tone: command.action === "off" ? "muted" : "ok",
            });
          }
          return c.json({ id }, 202);
        });
        app.patch("/automation", async (c) => {
          const saved = automation.update(await readBody(c, automationSchema));
          invalidate();
          return c.json(saved);
        });
      },
      alerts: () => diffuser.getAlerts(),
      announces: true,
    };
  },
});
