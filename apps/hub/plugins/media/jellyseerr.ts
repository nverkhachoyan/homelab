import { createCachedFetcher, errorMessage } from "../../server/sdk.js";
import type { JellyseerrStatus } from "./types.js";

const CACHE_TTL_MS = 30_000;
const TIMEOUT_MS = 5_000;

export interface JellyseerrSettings {
  url: string;
  apiKey: string;
}

interface RequestCount {
  pending?: number;
  approved?: number;
  processing?: number;
  available?: number;
}

export class Jellyseerr {
  private readonly status = createCachedFetcher({
    ttlMs: CACHE_TTL_MS,
    load: () => this.fetchStatus(),
    shouldCache: (status) => status.online,
  });

  constructor(private readonly settings: JellyseerrSettings) {}

  getStatus(): Promise<JellyseerrStatus> {
    return this.status.get();
  }

  private async fetchStatus(): Promise<JellyseerrStatus> {
    try {
      const base = this.settings.url.replace(/\/+$/, "");
      const response = await fetch(`${base}/api/v1/request/count`, {
        headers: { "X-Api-Key": this.settings.apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Jellyseerr returned HTTP ${response.status}`);
      const count = (await response.json()) as RequestCount;
      return {
        online: true,
        pendingCount: count.pending ?? 0,
        approvedCount: count.approved ?? 0,
        processingCount: count.processing ?? 0,
        availableCount: count.available ?? 0,
      };
    } catch (err) {
      return {
        online: false,
        pendingCount: 0,
        approvedCount: 0,
        processingCount: 0,
        availableCount: 0,
        error: errorMessage(err),
      };
    }
  }
}
