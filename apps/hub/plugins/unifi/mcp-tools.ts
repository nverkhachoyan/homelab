import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { RouterHealth } from "./health.js";

export function createNetworkTools(router: Pick<RouterHealth, "getStatus">): McpTool[] {
  return [
    defineTool({
      name: "get_network_status",
      description:
        "Get the home network's internet health, throughput, connected clients, router load and last speed test.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify(await router.getStatus());
      },
    }),
  ];
}
