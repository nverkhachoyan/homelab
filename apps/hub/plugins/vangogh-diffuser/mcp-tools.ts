import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { Diffuser } from "./diffuser.js";
import type { ScentAutomation } from "./scent-automation.js";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function createDiffuserTools(
  diffuser: Pick<Diffuser, "getStatus" | "sendCommand"> & { getWarnings?: () => string[] },
  automation: Pick<ScentAutomation, "get">,
): McpTool[] {
  return [
    defineTool({
      name: "get_diffuser",
      description:
        "Get the scent diffuser's state, oil level, onboard device settings, warnings, and auto-scent settings.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify({
          diffuser: diffuser.getStatus(),
          automation: automation.get(),
          warnings: diffuser.getWarnings?.() ?? [],
        });
      },
    }),
    defineTool({
      name: "trigger_scent_burst",
      description:
        "Run the scent diffuser for a short burst. Returns the id of the sent command; " +
        "check get_diffuser for the result.",
      access: "control",
      inputSchema: z.strictObject({
        durationSeconds: z
          .int()
          .min(30)
          .max(1800)
          .optional()
          .describe("Burst length in seconds. Omit to use the diffuser's default."),
      }),
      async run({ durationSeconds }) {
        const id = diffuser.sendCommand({ action: "burst", durationSeconds });
        return JSON.stringify({ id });
      },
    }),
    defineTool({
      name: "configure_diffuser",
      description:
        "Update the scent diffuser's onboard hardware settings (mode, grade 1–20, schedules, internal fan, child lock, clock sync).",
      access: "control",
      inputSchema: z
        .strictObject({
          fan: z.boolean().optional(),
          childLock: z.boolean().optional(),
          deviceMode: z.enum(["24h", "schedule"]).optional(),
          grade: z.int().min(1).max(20).optional(),
          schedules: z
            .array(
              z.strictObject({
                enabled: z.boolean(),
                days: z.array(z.int().min(0).max(6)).max(7),
                start: z.string().regex(TIME_RE),
                end: z.string().regex(TIME_RE),
                grade: z.int().min(1).max(20),
              }),
            )
            .max(5)
            .optional(),
          syncClock: z.boolean().optional(),
        })
        .refine((settings) => Object.keys(settings).length > 0, {
          message: "At least one setting is required",
        }),
      async run(settings) {
        const id = diffuser.sendCommand({ action: "configure", settings });
        return JSON.stringify({ id });
      },
    }),
  ];
}
