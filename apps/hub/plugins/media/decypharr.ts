import { readdir } from "node:fs/promises";
import { createCachedFetcher, errorMessage } from "../../server/sdk.js";
import type { DecypharrStatus } from "./types.js";

const CACHE_TTL_MS = 30_000;
const TIMEOUT_MS = 5_000;
const FAILURE_THRESHOLD = 2;

export interface DecypharrSettings {
  url: string;
  mountPath?: string;
}

/** Rejects (or throws) when the directory cannot be read, or returns directory entries. */
export type MountCheck = (path: string) => Promise<string[]> | string[];

export class Decypharr {
  private latest?: DecypharrStatus;
  private consecutiveFailures = 0;
  private pendingMountRead?: Promise<unknown>;
  private readonly status = createCachedFetcher({
    ttlMs: CACHE_TTL_MS,
    load: async () => {
      const next = await this.fetchStatus();
      this.latest = next;
      this.consecutiveFailures = next.online ? 0 : this.consecutiveFailures + 1;
      return next;
    },
    shouldCache: (status) => status.online && status.mountOk !== false,
  });

  constructor(
    private readonly settings: DecypharrSettings,
    private readonly checkMount: MountCheck = (path) => readdir(path),
  ) {}

  getStatus(): Promise<DecypharrStatus> {
    return this.status.get();
  }

  getAlerts(): string[] {
    const alerts: string[] = [];
    if (this.consecutiveFailures >= FAILURE_THRESHOLD) alerts.push("Decypharr is unreachable.");
    if (this.latest?.mountOk === false) {
      alerts.push("Decypharr Real-Debrid mount is unavailable.");
    }
    return alerts;
  }

  private async fetchStatus(): Promise<DecypharrStatus> {
    const [httpError, mountError] = await Promise.all([this.probeHttp(), this.probeMount()]);
    const error = httpError ?? mountError;
    return {
      online: httpError === undefined,
      mountOk: this.settings.mountPath ? mountError === undefined : null,
      ...(error !== undefined && { error }),
    };
  }

  private async probeHttp(): Promise<string | undefined> {
    try {
      let response = await this.request("/health");
      if (response.status === 404) response = await this.request("/");
      return response.ok ? undefined : `Decypharr returned HTTP ${response.status}`;
    } catch (err) {
      return errorMessage(err);
    }
  }

  private request(path: string): Promise<Response> {
    return fetch(`${this.settings.url.replace(/\/+$/, "")}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /**
   * A dead FUSE mount can block a read indefinitely. The read is raced against a timeout, and a
   * hung one is reused rather than repeated so that it ties up only one libuv thread.
   */
  private async probeMount(): Promise<string | undefined> {
    const { mountPath } = this.settings;
    if (!mountPath) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.pendingMountRead ??= Promise.resolve()
        .then(() => this.checkMount(mountPath))
        .finally(() => {
          this.pendingMountRead = undefined;
        });
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Reading the mount timed out")), TIMEOUT_MS);
      });
      const entries = await Promise.race([this.pendingMountRead, timeout]);
      if (Array.isArray(entries) && entries.length === 0) {
        return "Mount directory is empty";
      }
      return undefined;
    } catch (err) {
      return errorMessage(err);
    } finally {
      clearTimeout(timer);
    }
  }
}
