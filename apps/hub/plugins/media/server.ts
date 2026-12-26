import { definePlugin, z } from "../../server/sdk.js";
import { Jellyfin } from "./jellyfin.js";
import { createMediaTools } from "./mcp-tools.js";
import { RealDebrid } from "./real-debrid.js";
import type { MediaStatus } from "./types.js";

const REAL_DEBRID_POLL_MS = 10 * 60_000;

export default definePlugin({
  settings: z.strictObject({
    jellyfin: z.strictObject({ url: z.url(), apiKey: z.string() }),
    realDebridToken: z.string().optional(),
    realDebridWarnDays: z.number().nonnegative().default(7),
  }),

  setup({ settings, every }) {
    const jellyfin = new Jellyfin(settings.jellyfin);
    const realDebrid = settings.realDebridToken ? new RealDebrid(settings.realDebridToken) : null;
    if (realDebrid) every(REAL_DEBRID_POLL_MS, () => realDebrid.getStatus());

    async function getStatus(): Promise<MediaStatus> {
      const [jellyfinStatus, realDebridStatus] = await Promise.all([
        jellyfin.getStatus(),
        realDebrid?.getStatus() ?? null,
      ]);
      return { jellyfin: jellyfinStatus, realDebrid: realDebridStatus };
    }

    return {
      routes(app) {
        app.get("/status", async (c) => c.json(await getStatus()));
        app.post("/scan", async (c) => {
          await jellyfin.scanLibrary();
          return c.json({ status: "started" });
        });
      },
      alerts: () => realDebrid?.getAlerts(settings.realDebridWarnDays) ?? [],
      tools: createMediaTools({ getStatus, scanLibrary: () => jellyfin.scanLibrary() }),
    };
  },
});
