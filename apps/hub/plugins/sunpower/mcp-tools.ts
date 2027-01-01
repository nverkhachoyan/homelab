import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { SolarMonitor } from "./monitor.js";

export function createSolarTools(monitor: Pick<SolarMonitor, "getStatus">): McpTool[] {
  return [
    defineTool({
      name: "get_solar_status",
      description:
        "Get current solar production, today's and lifetime energy, and how many panels are active.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify(monitor.getStatus());
      },
    }),
  ];
}
