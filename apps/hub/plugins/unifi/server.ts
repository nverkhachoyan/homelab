import { definePlugin, upstream, z } from "../../server/sdk.js";
import { RouterHealth } from "./health.js";
import { createNetworkTools } from "./mcp-tools.js";

const POLL_INTERVAL_MS = 30_000;

export default definePlugin({
  settings: z.strictObject({
    url: z.url(),
    apiKey: z.string(),
    site: z.string().default("default"),
    certificateName: z.string().default("unifi.local"),
  }),

  setup({ settings, log, every }) {
    const router = new RouterHealth(settings, log);
    every(POLL_INTERVAL_MS, () => router.poll());

    return {
      routes: (app) =>
        app.get("/status", async (c) => c.json(await upstream(() => router.getStatus()))),
      alerts: () => router.getAlerts(),
      tools: createNetworkTools(router),
    };
  },
});
