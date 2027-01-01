import { definePlugin, defineTool, z } from "../../server/sdk.js";
import { PveCluster } from "./cluster.js";

const POLL_INTERVAL_MS = 60_000;

export default definePlugin({
  settings: z.strictObject({
    url: z.url(),
    tokenId: z.string().min(1),
    tokenSecret: z.string().min(1),
    certificateName: z.string().min(1),
    diskWarnPercent: z.number().min(1).max(100).default(85),
  }),

  setup({ settings, log, every }) {
    const cluster = new PveCluster(settings, log);
    every(POLL_INTERVAL_MS, () => cluster.poll());

    return {
      routes: (app) => app.get("/status", (c) => c.json(cluster.getStatus())),
      alerts: () => cluster.getAlerts(),
      tools: [
        defineTool({
          name: "get_proxmox_status",
          description: "Get Proxmox VE node health, CPU, memory, root disk and storage usage.",
          access: "read",
          inputSchema: z.strictObject({}),
          async run() {
            return JSON.stringify(cluster.getStatus());
          },
        }),
      ],
    };
  },
});
