import { z } from "zod";
import type { ActivityLog } from "../activity.js";
import { defineTool, type McpTool } from "./rpc.js";

export function createActivityTools(activity: ActivityLog): McpTool[] {
  return [
    defineTool({
      name: "get_recent_activity",
      description:
        "Get the unified chronological feed of recent homelab activity (thermostat, diffuser, blinds/lights, camera detections, alerts, and notifications).",
      inputSchema: z.strictObject({
        limit: z.int().min(1).max(100).default(25).describe("Maximum number of events to return."),
        category: z
          .enum(["home", "security", "system", "notify"])
          .optional()
          .describe("Optional category filter."),
      }),
      async run({ limit, category }) {
        return JSON.stringify({ events: activity.list({ limit, category }) });
      },
    }),
  ];
}
