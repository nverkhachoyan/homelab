import { createCachedFetcher, errorMessage } from "../../server/sdk.js";
import type { ArrHealthItem, ArrStatus } from "./types.js";

const CACHE_TTL_MS = 30_000;
const TIMEOUT_MS = 5_000;

export interface ArrSettings {
  url: string;
  apiKey: string;
}

interface QueueRecord {
  status?: string;
  trackedDownloadState?: string;
  trackedDownloadStatus?: string;
  errorMessage?: string;
}

interface Queue {
  totalRecords?: number;
  records?: QueueRecord[];
}

function isStuck({
  status,
  trackedDownloadState,
  trackedDownloadStatus,
  errorMessage,
}: QueueRecord): boolean {
  return (
    trackedDownloadState === "importBlocked" ||
    trackedDownloadStatus === "warning" ||
    trackedDownloadStatus === "error" ||
    status === "warning" ||
    status === "failed" ||
    Boolean(errorMessage)
  );
}

/** Client for the v3 API that Radarr and Sonarr share. */
export class ArrClient {
  /** Kept while the service is unreachable, so that alerts don't clear and fire again. */
  private healthErrors: string[] = [];
  private readonly status = createCachedFetcher({
    ttlMs: CACHE_TTL_MS,
    load: async () => {
      const next = await this.fetchStatus();
      if (next.online) {
        this.healthErrors = next.warnings
          .filter((item) => item.type === "error")
          .map((item) => `${this.name}: ${item.message}`);
      }
      return next;
    },
    shouldCache: (status) => status.online,
  });

  constructor(
    private readonly name: string,
    private readonly settings: ArrSettings,
  ) {}

  getStatus(): Promise<ArrStatus> {
    return this.status.get();
  }

  getAlerts(): string[] {
    return this.healthErrors;
  }

  private async fetchStatus(): Promise<ArrStatus> {
    try {
      const [health, queue] = await Promise.all([
        this.get<Partial<ArrHealthItem>[]>("/api/v3/health"),
        this.get<Queue>("/api/v3/queue?page=1&pageSize=100"),
      ]);
      const records = queue.records ?? [];
      return {
        name: this.name,
        online: true,
        warnings: health
          .filter((item) => item.type !== "ok")
          .map(({ source = "", type = "warning", message = "" }) => ({ source, type, message })),
        queueCount: queue.totalRecords ?? records.length,
        stuckCount: records.filter(isStuck).length,
      };
    } catch (err) {
      return {
        name: this.name,
        online: false,
        warnings: [],
        queueCount: 0,
        stuckCount: 0,
        error: errorMessage(err),
      };
    }
  }

  private async get<T>(path: string): Promise<T> {
    const response = await fetch(`${this.settings.url.replace(/\/+$/, "")}${path}`, {
      headers: { "X-Api-Key": this.settings.apiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${this.name} returned HTTP ${response.status}`);
    return response.json() as Promise<T>;
  }
}
