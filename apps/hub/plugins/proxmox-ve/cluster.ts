import { errorMessage, getLocalJson, type Logger } from "../../server/sdk.js";
import type { PveNode, PveStatus, PveStorage } from "./types.js";

const DISK_WARN_PERCENT = 85;
const FAILURE_THRESHOLD = 2;

export interface PveResource {
  type: string;
  node?: string;
  storage?: string;
  status?: string;
  shared?: number | boolean;
  cpu?: number;
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  uptime?: number;
}

export interface ClusterSettings {
  url: string;
  tokenId: string;
  tokenSecret: string;
  certificateName: string;
  diskWarnPercent?: number;
}

export type ClusterQuery = () => Promise<unknown>;

function percent(used: number | undefined, total: number | undefined): number | null {
  if (used === undefined || !total || total <= 0) return null;
  return Math.round((used / total) * 100);
}

export function parseNodes(resources: PveResource[]): PveNode[] {
  return resources
    .filter((resource) => resource.type === "node")
    .map(({ node, status, cpu, mem, maxmem, disk, maxdisk, uptime }) => ({
      name: node ?? "unknown",
      online: status === "online",
      cpuPercent: cpu === undefined ? null : Math.round(cpu * 100),
      memoryUsedBytes: mem ?? 0,
      memoryTotalBytes: maxmem ?? 0,
      memoryPercent: percent(mem, maxmem),
      diskUsedBytes: disk ?? 0,
      diskTotalBytes: maxdisk ?? 0,
      diskPercent: percent(disk, maxdisk),
      uptimeSeconds: uptime ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A shared storage is listed once per node; keep one, preferably from a node that can reach it. */
export function parseStorages(resources: PveResource[]): PveStorage[] {
  const storages = resources
    .filter((resource) => resource.type === "storage")
    .flatMap(({ node = "unknown", storage = "unknown", status, shared, disk, maxdisk }) => {
      const usedPercent = percent(disk, maxdisk);
      if (usedPercent === null) return [];
      return [
        {
          id: `${node}/${storage}`,
          node,
          storage,
          usedBytes: disk ?? 0,
          totalBytes: maxdisk ?? 0,
          usedPercent,
          status: status ?? "unknown",
          shared: Boolean(shared),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.status === "available") - Number(a.status === "available") ||
        a.node.localeCompare(b.node),
    );

  const unique = new Map<string, PveStorage>();
  for (const storage of storages) {
    const key = storage.shared ? storage.storage : storage.id;
    if (!unique.has(key)) unique.set(key, storage);
  }
  return [...unique.values()].sort(
    (a, b) => b.usedPercent - a.usedPercent || a.id.localeCompare(b.id),
  );
}

export class PveCluster {
  private resources?: PveResource[];
  private error?: string;
  private consecutiveFailures = 0;

  constructor(
    private readonly settings: ClusterSettings,
    private readonly log: Logger,
    private readonly queryOverride?: ClusterQuery,
  ) {}

  getStatus(): PveStatus {
    return {
      online: Boolean(this.resources) && !this.error,
      error: this.error,
      nodes: parseNodes(this.resources ?? []),
      storages: parseStorages(this.resources ?? []),
      diskWarnPercent: this.settings.diskWarnPercent ?? DISK_WARN_PERCENT,
    };
  }

  getAlerts(): string[] {
    const { nodes, storages, diskWarnPercent } = this.getStatus();
    const isFull = (usedPercent: number | null) =>
      usedPercent !== null && usedPercent >= diskWarnPercent;
    return [
      ...(this.error && this.consecutiveFailures >= FAILURE_THRESHOLD
        ? ["Proxmox VE cluster is unreachable."]
        : []),
      ...nodes
        .filter((node) => !node.online)
        .map((node) => `Proxmox node ${node.name} is offline.`),
      ...nodes
        .filter((node) => isFull(node.diskPercent))
        .map((node) => `Proxmox node ${node.name} root disk is ${node.diskPercent}% full.`),
      ...storages
        .filter((s) => isFull(s.usedPercent))
        .map((s) => `Proxmox storage ${s.storage} (${s.node}) is ${s.usedPercent}% full.`),
    ];
  }

  async poll(): Promise<void> {
    try {
      const resources = await this.query();
      if (parseNodes(resources).length === 0) {
        throw new Error("Proxmox VE returned no nodes (check PVEAuditor token permissions)");
      }
      this.resources = resources;
      this.error = undefined;
      this.consecutiveFailures = 0;
    } catch (err) {
      this.error = errorMessage(err);
      this.consecutiveFailures += 1;
      this.log.warn(`status failed: ${this.error}`);
    }
  }

  private async query(): Promise<PveResource[]> {
    if (this.queryOverride) return (await this.queryOverride()) as PveResource[];
    const { url, tokenId, tokenSecret, certificateName } = this.settings;
    const { data } = await getLocalJson<{ data: PveResource[] }>(
      new URL("/api2/json/cluster/resources", url),
      {
        certificateName,
        headers: { Authorization: `PVEAPIToken=${tokenId}=${tokenSecret}` },
      },
    );
    return data;
  }
}
