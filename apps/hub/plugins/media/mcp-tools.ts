import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { MediaStatus } from "./types.js";

export function createMediaTools({
  getStatus,
  scanLibrary,
}: {
  getStatus: () => Promise<MediaStatus>;
  scanLibrary: () => Promise<void>;
}): McpTool[] {
  return [
    defineTool({
      name: "get_media_status",
      description:
        "Get Jellyfin library counts and active sessions, Real-Debrid account status, and any " +
        "configured Jellyseerr, Radarr, Sonarr, and Decypharr status.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify(await getStatus());
      },
    }),
    defineTool({
      name: "scan_jellyfin_library",
      description: "Start a Jellyfin library scan to pick up newly added media.",
      access: "control",
      inputSchema: z.object({}),
      async run() {
        await scanLibrary();
        return "Library scan started.";
      },
    }),
  ];
}
