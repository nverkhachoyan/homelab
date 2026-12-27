import { definePlugin, z } from "../../server/sdk.js";
import { createSolarTools } from "./mcp-tools.js";
import { SolarMonitor } from "./monitor.js";

const POLL_INTERVAL_MS = 5 * 60_000;

const enphaseSettings = z.strictObject({
  url: z.url(),
  certificateName: z.string().min(1),
  token: z.string().min(1),
});

export default definePlugin({
  settings: z.strictObject({
    url: z.url(),
    password: z.string(),
    houseMeterMode: z.enum(["net-grid", "consumption", "consumption-inverted"]).default("net-grid"),
    enphase: enphaseSettings.optional(),
  }),

  setup({ settings, store, log, every }) {
    const monitor = new SolarMonitor(settings, store("history"), log);
    every(POLL_INTERVAL_MS, () => monitor.poll());

    return {
      routes: (app) =>
        app
          .get("/status", (c) => c.json(monitor.getStatus()))
          .get("/history", (c) => c.json(monitor.getHistory())),
      alerts: () => monitor.getAlerts(),
      tools: createSolarTools(monitor),
    };
  },
});
