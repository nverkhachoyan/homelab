import { createCachedFetcher, errorMessage } from "../../server/sdk.js";
import type { RealDebridStatus } from "./types.js";

const USER_URL = "https://api.real-debrid.com/rest/1.0/user";
const CACHE_TTL_MS = 60_000;
const TIMEOUT_MS = 8_000;
const SECONDS_PER_DAY = 86_400;

const FAILURE_THRESHOLD = 2;

export class RealDebrid {
  private latest?: RealDebridStatus;
  private consecutiveFailures = 0;
  private readonly status = createCachedFetcher({
    ttlMs: CACHE_TTL_MS,
    load: async () => {
      const next = await this.fetchStatus();
      this.latest = next;
      this.consecutiveFailures = next.online ? 0 : this.consecutiveFailures + 1;
      return next;
    },
    shouldCache: (status) => status.online,
  });

  constructor(private readonly token: string) {}

  getStatus(): Promise<RealDebridStatus> {
    return this.status.get();
  }

  getAlerts(warnDays = 7): string[] {
    if (!this.latest) return [];
    if (!this.latest.online) {
      return this.consecutiveFailures >= FAILURE_THRESHOLD ? ["Real-Debrid is unreachable."] : [];
    }
    const days = this.latest.premiumDaysLeft;
    if (days === undefined) return [];
    if (days <= 0) return ["Real-Debrid premium has expired."];
    if (days >= warnDays) return [];
    return [`Real-Debrid premium expires in ${days} ${days === 1 ? "day" : "days"}.`];
  }

  private async fetchStatus(): Promise<RealDebridStatus> {
    try {
      const response = await fetch(USER_URL, {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const user = (await response.json()) as {
        username?: string;
        type?: string;
        premium?: number;
      };
      return {
        online: true,
        username: user.username,
        accountType: user.type,
        premiumDaysLeft:
          user.premium === undefined ? undefined : Math.floor(user.premium / SECONDS_PER_DAY),
      };
    } catch (err) {
      return { online: false, error: errorMessage(err) };
    }
  }
}
