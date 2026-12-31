import { definePlugin, upstream, z } from "../../server/sdk.js";
import { ArrClient } from "./arr.js";
import { Decypharr } from "./decypharr.js";
import { Jellyfin } from "./jellyfin.js";
import { Jellyseerr } from "./jellyseerr.js";
import { createMediaTools } from "./mcp-tools.js";
import { RealDebrid } from "./real-debrid.js";
import type { MediaStatus } from "./types.js";

const REAL_DEBRID_POLL_MS = 10 * 60_000;
const PIPELINE_POLL_MS = 60_000;

const apiService = z.strictObject({ url: z.url(), apiKey: z.string().min(1) });

export default definePlugin({
  settings: z.strictObject({
    jellyfin: z.strictObject({ url: z.url(), apiKey: z.string() }),
    realDebridToken: z.string().optional(),
    realDebridWarnDays: z.number().nonnegative().default(7),
    jellyseerr: apiService.optional(),
    radarr: apiService.optional(),
    sonarr: apiService.optional(),
    decypharr: z.strictObject({ url: z.url(), mountPath: z.string().optional() }).optional(),
  }),

  setup({ settings, every }) {
    const jellyfin = new Jellyfin(settings.jellyfin);
    const realDebrid = settings.realDebridToken ? new RealDebrid(settings.realDebridToken) : null;
    if (realDebrid) every(REAL_DEBRID_POLL_MS, () => realDebrid.getStatus());
    const jellyseerr = settings.jellyseerr ? new Jellyseerr(settings.jellyseerr) : null;
    const radarr = settings.radarr ? new ArrClient("Radarr", settings.radarr) : null;
    const sonarr = settings.sonarr ? new ArrClient("Sonarr", settings.sonarr) : null;
    const decypharr = settings.decypharr ? new Decypharr(settings.decypharr) : null;
    for (const client of [radarr, sonarr, decypharr]) {
      if (client) every(PIPELINE_POLL_MS, () => client.getStatus());
    }

    async function getStatus(): Promise<MediaStatus> {
      const [jellyfinStatus, realDebridStatus, requests, movies, series, downloader] =
        await Promise.all([
          jellyfin.getStatus(),
          realDebrid?.getStatus() ?? null,
          jellyseerr?.getStatus(),
          radarr?.getStatus(),
          sonarr?.getStatus(),
          decypharr?.getStatus(),
        ]);
      return {
        jellyfin: jellyfinStatus,
        realDebrid: realDebridStatus,
        ...(requests && { jellyseerr: requests }),
        ...(movies && { radarr: movies }),
        ...(series && { sonarr: series }),
        ...(downloader && { decypharr: downloader }),
      };
    }

    return {
      routes(app) {
        app.get("/status", async (c) => c.json(await upstream(() => getStatus())));
        app.post("/scan", async (c) => {
          await upstream(() => jellyfin.scanLibrary());
          return c.json({ status: "started" });
        });
      },
      alerts: () => [
        ...(realDebrid?.getAlerts(settings.realDebridWarnDays) ?? []),
        ...(decypharr?.getAlerts() ?? []),
        ...(radarr?.getAlerts() ?? []),
        ...(sonarr?.getAlerts() ?? []),
      ],
      tools: createMediaTools({ getStatus, scanLibrary: () => jellyfin.scanLibrary() }),
    };
  },
});
