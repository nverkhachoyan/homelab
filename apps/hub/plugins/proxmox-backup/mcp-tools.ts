import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { BackupServer } from "./backups.js";

export function createBackupTools(server: Pick<BackupServer, "getStatus">): McpTool[] {
  return [
    defineTool({
      name: "get_backup_status",
      description:
        "Get the latest backup of each VM, stale or damaged backups, and datastore usage.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify(server.getStatus());
      },
    }),
  ];
}
