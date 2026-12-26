import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { Diffuser } from "./diffuser.js";
import type { ScentAutomation } from "./scent-automation.js";

export function createDiffuserTools(
  diffuser: Pick<Diffuser, "getStatus" | "sendCommand">,
  automation: Pick<ScentAutomation, "get">,
): McpTool[] {
  return [
    defineTool({
      name: "get_diffuser",
      description: "Get the scent diffuser's state, oil level and auto-scent settings.",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify({ diffuser: diffuser.getStatus(), automation: automation.get() });
      },
    }),
    defineTool({
      name: "trigger_scent_burst",
      description:
        "Run the scent diffuser for a short burst. Returns the id of the sent command; " +
        "check get_diffuser for the result.",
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
  ];
}
