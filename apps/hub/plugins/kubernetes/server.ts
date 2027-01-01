import { definePlugin, defineTool, z } from "../../server/sdk.js";
import { KubernetesMonitor } from "./cluster.js";

const POLL_INTERVAL_MS = 60_000;
const DEFAULT_API_URL = "https://kubernetes.default.svc";
const DEFAULT_TOKEN_FILE = "/var/run/secrets/kubernetes.io/serviceaccount/token";
const DEFAULT_CA_FILE = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt";

const diskPathSchema = z.strictObject({
  label: z.string().min(1),
  path: z.string().min(1),
});

export default definePlugin({
  settings: z.strictObject({
    apiUrl: z.url().default(DEFAULT_API_URL),
    tokenFile: z.string().min(1).default(DEFAULT_TOKEN_FILE),
    caFile: z.string().default(DEFAULT_CA_FILE),
    diskWarnPercent: z.number().min(1).max(100).default(85),
    diskPaths: z.array(diskPathSchema).default([{ label: "k3s root", path: "/data" }]),
  }),

  setup({ settings, log, every }) {
    const monitor = new KubernetesMonitor(settings, log);
    every(POLL_INTERVAL_MS, () => monitor.poll());

    return {
      routes: (app) => app.get("/status", (c) => c.json(monitor.getStatus())),
      alerts: () => monitor.getAlerts(),
      tools: [
        defineTool({
          name: "get_kubernetes_status",
          description:
            "Get k3s node readiness, CPU/memory usage, disk space, and unhealthy pod status.",
          access: "read",
          inputSchema: z.strictObject({}),
          async run() {
            return JSON.stringify(monitor.getStatus());
          },
        }),
      ],
    };
  },
});
