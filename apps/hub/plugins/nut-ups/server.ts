import { definePlugin, defineTool, z } from "../../server/sdk.js";
import { UpsMonitor } from "./ups.js";
import { queryUpsd, UPSD_PORT } from "./upsd.js";

const POLL_INTERVAL_MS = 15_000;

export default definePlugin({
  settings: z.strictObject({
    name: z.string().default("UPS"),
    host: z.string().min(1),
    port: z.int().min(1).max(65535).default(UPSD_PORT),
    // Goes into a protocol line, so no whitespace or newlines.
    upsName: z
      .string()
      .regex(/^[A-Za-z0-9._-]+$/)
      .default("cyberpower"),
  }),

  setup({ settings, log, events, every, notify }) {
    const ups = new UpsMonitor({
      name: settings.name,
      log,
      query: () => queryUpsd(settings),
      notify,
      onChange: () => events.emit("invalidate", { topic: "nut-ups" }),
    });
    every(POLL_INTERVAL_MS, () => ups.poll());

    return {
      routes: (app) => app.get("/status", (c) => c.json(ups.getStatus())),
      alerts: () => ups.getAlerts(),
      announces: true,
      tools: [
        defineTool({
          name: "get_ups_status",
          description:
            "Get the UPS power status: mains or battery, charge, load, estimated runtime and input voltage.",
          inputSchema: z.strictObject({}),
          async run() {
            return JSON.stringify(ups.getStatus());
          },
        }),
      ],
    };
  },
});
