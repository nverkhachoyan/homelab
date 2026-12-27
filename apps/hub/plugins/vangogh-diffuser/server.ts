import { definePlugin, readBody, z } from "../../server/sdk.js";
import { Diffuser } from "./diffuser.js";
import { createDiffuserTools } from "./mcp-tools.js";
import { OilReminder } from "./oil-reminder.js";
import { ScentAutomation } from "./scent-automation.js";
import type { DiffuserOverview } from "./types.js";

const OIL_CHECK_INTERVAL_MS = 5 * 60_000;

const commandSchema = z.object({
  action: z.enum(["on", "off", "burst", "refresh"]),
  durationSeconds: z.number().positive().optional(),
});

const automationSchema = z
  .object({
    enabled: z.boolean(),
    respectQuietHours: z.boolean(),
    burstSeconds: z.int().min(30).max(1800),
    cooldownMinutes: z.int().min(5).max(720),
  })
  .partial();

export default definePlugin({
  settings: z.strictObject({ name: z.string().default("Diffuser") }),

  setup({ settings, mqtt, log, store, events, every, notify, inQuietHours, recordActivity }) {
    const automation = new ScentAutomation(store("automation"));
    const changed = () => events.emit("invalidate", { topic: "vangogh-diffuser" });
    const diffuser = new Diffuser({
      name: settings.name,
      mqtt,
      automation,
      log,
      inQuietHours,
      onChange: changed,
      recordActivity,
    });
    const oilReminder = new OilReminder({
      store: store("oil"),
      getStatus: () => diffuser.getStatus(),
      inQuietHours,
      speak: (message) => notify({ mode: "speak", message }),
    });

    events.on("hvac-started", ({ action }) => diffuser.handleHvacStarted(action));
    every(OIL_CHECK_INTERVAL_MS, () => oilReminder.check());

    return {
      tools: createDiffuserTools(diffuser, automation),
      routes(app) {
        app.get("/status", (c) => {
          const overview: DiffuserOverview = {
            diffuser: diffuser.getStatus(),
            automation: automation.get(),
          };
          return c.json(overview);
        });
        app.post("/command", async (c) => {
          const command = await readBody(c, commandSchema);
          const id = diffuser.sendCommand(command);
          if (command.action !== "refresh") {
            const label =
              command.action === "burst"
                ? `${command.durationSeconds ?? 60}s burst`
                : `turned ${command.action}`;
            recordActivity({
              category: "home",
              title: `${settings.name}: ${label}`,
              detail: "Manual",
              tone: command.action === "off" ? "muted" : "ok",
            });
          }
          return c.json({ id }, 202);
        });
        app.patch("/automation", async (c) => {
          const saved = automation.update(await readBody(c, automationSchema));
          changed();
          return c.json(saved);
        });
      },
      alerts: () => diffuser.getAlerts(),
    };
  },
});
