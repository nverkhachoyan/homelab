import { definePlugin, readQuery, z } from "../../server/sdk.js";
import { createSolarTools } from "./mcp-tools.js";
import { SolarMonitor } from "./monitor.js";

const POLL_INTERVAL_MS = 5 * 60_000;

const historyQuerySchema = z.object({
  days: z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : value),
    z.coerce.number().int().min(1).optional(),
  ),
});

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

  async setup({ settings, store, db, log, every }) {
    const monitor = new SolarMonitor(settings, store("history"), log, db);
    await monitor.load();
    every(POLL_INTERVAL_MS, () => monitor.poll());

    return {
      routes: (app) =>
        app
          .get("/status", (c) => c.json(monitor.getStatus()))
          .get("/history", (c) => {
            const { days } = readQuery(c, historyQuerySchema);
            return c.json(monitor.getHistory(new Date(), days));
          }),
      alerts: () => monitor.getAlerts(),
      tools: createSolarTools(monitor),
      stop: () => monitor.flush(),
    };
  },
});
