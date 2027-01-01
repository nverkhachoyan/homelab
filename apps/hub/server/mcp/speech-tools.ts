import { z } from "zod";
import type { Notifier } from "../notifier.js";
import type { NotifyMode } from "../types.js";
import { defineTool, type McpTool } from "./rpc.js";

const DESCRIPTIONS: Record<NotifyMode, string> = {
  speak:
    "Say a message out loud on the user's speaker. Use for status updates, finished tasks, or when you need the user's attention.",
  announce:
    "Like speak, but plays an announcement chime first. Use for things the user should notice right away.",
};

function createSpeechTool(mode: NotifyMode, notifier: Notifier): McpTool {
  return defineTool({
    name: mode,
    description: DESCRIPTIONS[mode],
    access: "notify",
    mutatesState: true,
    inputSchema: z.strictObject({
      message: z.string().trim().min(1).describe("What to say, as plain text."),
      urgent: z
        .boolean()
        .default(false)
        .describe("Also push it to the user's phone. Use only when it can't wait."),
    }),
    async run({ message, urgent }) {
      await notifier.send({ mode, message, urgent, source: "mcp" });
      return "Sent.";
    },
  });
}

export function createSpeechTools(notifier: Notifier): McpTool[] {
  return [createSpeechTool("speak", notifier), createSpeechTool("announce", notifier)];
}
