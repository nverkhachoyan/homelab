import { createCachedFetcher, errorMessage, getLocalJson, type Logger } from "../../server/sdk.js";
import type { NetworkStatus } from "./types.js";

const CACHE_TTL_MS = 10_000;

interface HealthSubsystem {
  subsystem: string;
  status?: string;
  num_user?: number;
  num_sta?: number;
  isp_name?: string;
  latency?: number;
  uptime?: number;
  "rx_bytes-r"?: number;
  "tx_bytes-r"?: number;
  xput_down?: number;
  xput_up?: number;
  speedtest_lastrun?: number;
  gw_name?: string;
  "gw_system-stats"?: { cpu?: string; mem?: string; uptime?: string };
}

export interface HealthResponse {
  data?: HealthSubsystem[];
}

function toNumber(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

function bytesToBits(bytes: unknown): number | null {
  const value = toNumber(bytes);
  return value === null ? null : value * 8;
}

export function parseHealth(response: HealthResponse): NetworkStatus {
  const find = (name: string) => response.data?.find((s) => s.subsystem === name);
  const wan = find("wan");
  const internet = find("www");
  if (!wan || !internet) {
    throw new Error("The router returned an unexpected response");
  }
  const system = wan["gw_system-stats"];

  return {
    online: true,
    internetUp: internet.status === "ok",
    isp: wan.isp_name ?? null,
    latencyMs: toNumber(internet.latency),
    internetUptimeSeconds: toNumber(internet.uptime),
    downloadBps: bytesToBits(wan["rx_bytes-r"]),
    uploadBps: bytesToBits(wan["tx_bytes-r"]),
    wifiClients: toNumber(find("wlan")?.num_user),
    wiredClients: toNumber(find("lan")?.num_user),
    totalClients: toNumber(wan.num_sta),
    router: {
      name: wan.gw_name ?? "UniFi router",
      cpuPercent: toNumber(system?.cpu),
      memoryPercent: toNumber(system?.mem),
      uptimeSeconds: toNumber(system?.uptime),
    },
    speedtest: internet.speedtest_lastrun
      ? {
          downloadMbps: internet.xput_down ?? 0,
          uploadMbps: internet.xput_up ?? 0,
          ranAt: new Date(internet.speedtest_lastrun * 1000).toISOString(),
        }
      : null,
  };
}

export interface RouterSettings {
  url: string;
  apiKey: string;
  site: string;
  certificateName: string;
}

function requestHealth(settings: RouterSettings): Promise<HealthResponse> {
  const { url, apiKey, site, certificateName } = settings;
  return getLocalJson<HealthResponse>(
    new URL(`/proxy/network/api/s/${encodeURIComponent(site)}/stat/health`, url),
    { certificateName, headers: { "X-API-KEY": apiKey } },
  );
}

export class RouterHealth {
  private latest?: NetworkStatus;
  private readonly status = createCachedFetcher({
    ttlMs: CACHE_TTL_MS,
    load: () => this.check(),
    shouldCache: (status) => status.online,
  });

  constructor(
    settings: RouterSettings,
    private readonly log: Logger,
    private readonly fetchHealth = () => requestHealth(settings),
  ) {}

  getStatus(): Promise<NetworkStatus> {
    return this.status.get();
  }

  /** Background check, sharing the cache so it never doubles up with a `/status` request. */
  poll(): Promise<NetworkStatus> {
    return this.status.get();
  }

  getAlerts(): string[] {
    if (!this.latest) return [];
    if (!this.latest.online) return ["The UniFi router is unreachable."];
    return this.latest.internetUp === false ? ["The internet connection is down."] : [];
  }

  private async check(): Promise<NetworkStatus> {
    try {
      this.latest = parseHealth(await this.fetchHealth());
    } catch (err) {
      this.log.warn(`router request failed: ${errorMessage(err)}`);
      this.latest = { online: false, error: errorMessage(err) };
    }
    return this.latest;
  }
}
