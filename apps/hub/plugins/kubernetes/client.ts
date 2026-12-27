import fs from "node:fs";
import https from "node:https";
import { HttpStatusError } from "../../server/sdk.js";
import type { K8sDiskUsage, K8sNodeStatus, K8sPodIssue } from "./types.js";

const TIMEOUT_MS = 8_000;
const STARTUP_GRACE_MS = 2 * 60_000;
const PRESSURE_CONDITIONS = new Set(["DiskPressure", "MemoryPressure", "PIDPressure"]);

export interface K8sDiskSetting {
  label: string;
  path: string;
}

export interface K8sSettings {
  apiUrl: string;
  tokenFile: string;
  caFile: string;
  diskWarnPercent: number;
  diskPaths: K8sDiskSetting[];
}

export interface RawK8sNode {
  metadata?: { name?: string };
  status?: {
    conditions?: Array<{ type?: string; status?: string }>;
    capacity?: Record<string, string>;
    allocatable?: Record<string, string>;
    nodeInfo?: { kubeletVersion?: string };
  };
}

export interface RawK8sNodeMetric {
  metadata?: { name?: string };
  usage?: { cpu?: string; memory?: string };
}

export interface RawContainerStatus {
  name?: string;
  ready?: boolean;
  restartCount?: number;
  state?: {
    waiting?: { reason?: string };
    terminated?: { reason?: string; exitCode?: number };
  };
}

export interface RawK8sPod {
  metadata?: {
    name?: string;
    namespace?: string;
    creationTimestamp?: string;
    deletionTimestamp?: string;
  };
  spec?: { nodeName?: string };
  status?: {
    phase?: string;
    reason?: string;
    initContainerStatuses?: RawContainerStatus[];
    containerStatuses?: RawContainerStatus[];
  };
}

/** Parses Kubernetes CPU quantities into cores (e.g. "101328855n", "250m", "4"). */
export function parseCpuCores(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)(n|u|m)?$/);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2];
  if (unit === "n") return value / 1e9;
  if (unit === "u") return value / 1e6;
  if (unit === "m") return value / 1e3;
  return value;
}

const BINARY_SUFFIXES: Record<string, number> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

const DECIMAL_SUFFIXES: Record<string, number> = {
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
};

/** Parses Kubernetes memory/storage quantities into bytes (e.g. "3585432Ki", "16Gi"). */
export function parseBytes(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|k|M|G|T)?$/);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const suffix = match[2];
  if (!suffix) return value;
  const mult = BINARY_SUFFIXES[suffix] ?? DECIMAL_SUFFIXES[suffix];
  return mult ? value * mult : null;
}

export function parseNodes(
  nodes: readonly RawK8sNode[],
  metrics: readonly RawK8sNodeMetric[],
  pods: readonly RawK8sPod[],
): K8sNodeStatus[] {
  const metricsByName = new Map(metrics.map((m) => [m.metadata?.name ?? "", m.usage]));
  const podCounts = new Map<string, number>();
  for (const pod of pods) {
    const nodeName = pod.spec?.nodeName;
    if (nodeName && pod.status?.phase !== "Succeeded" && pod.status?.phase !== "Failed") {
      podCounts.set(nodeName, (podCounts.get(nodeName) ?? 0) + 1);
    }
  }

  return nodes
    .map((node): K8sNodeStatus => {
      const name = node.metadata?.name ?? "unknown";
      const conditions = node.status?.conditions ?? [];
      const ready = conditions.some((c) => c.type === "Ready" && c.status === "True");
      const pressures = conditions
        .filter((c) => c.type && PRESSURE_CONDITIONS.has(c.type) && c.status === "True")
        .map((c) => c.type as string);

      const capCpu = parseCpuCores(node.status?.allocatable?.cpu ?? node.status?.capacity?.cpu);
      const capMem = parseBytes(node.status?.allocatable?.memory ?? node.status?.capacity?.memory);
      const usage = metricsByName.get(name);
      const usedCpu = parseCpuCores(usage?.cpu);
      const usedMem = parseBytes(usage?.memory);

      const cpuPercent =
        capCpu && usedCpu !== null ? Math.min(100, Math.round((usedCpu / capCpu) * 100)) : null;
      const memoryPercent =
        capMem && usedMem !== null ? Math.min(100, Math.round((usedMem / capMem) * 100)) : null;
      const podCapRaw = Number.parseInt(node.status?.allocatable?.pods ?? "", 10);

      return {
        name,
        ready,
        pressures,
        cpuPercent,
        memoryPercent,
        memoryUsedGb: usedMem !== null ? Number((usedMem / 1024 ** 3).toFixed(1)) : null,
        memoryTotalGb: capMem !== null ? Number((capMem / 1024 ** 3).toFixed(1)) : null,
        podCount: podCounts.get(name) ?? 0,
        podCapacity: Number.isFinite(podCapRaw) ? podCapRaw : null,
        kubeletVersion: node.status?.nodeInfo?.kubeletVersion ?? "",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function containerReason(statuses: readonly RawContainerStatus[]): string | null {
  for (const status of statuses) {
    if (status.state?.waiting?.reason) return status.state.waiting.reason;
    if (status.state?.terminated && status.state.terminated.exitCode !== 0) {
      return status.state.terminated.reason ?? `Exit ${status.state.terminated.exitCode}`;
    }
  }
  return null;
}

export function summarizePods(
  pods: readonly RawK8sPod[],
  nowMs: number,
): { totalPods: number; healthyPods: number; totalRestarts: number; issues: K8sPodIssue[] } {
  let totalPods = 0;
  let healthyPods = 0;
  let totalRestarts = 0;
  const issues: K8sPodIssue[] = [];

  for (const pod of pods) {
    // Ignore terminating pods during rolling deploys.
    if (pod.metadata?.deletionTimestamp) continue;
    const phase = pod.status?.phase ?? "Unknown";
    if (phase === "Succeeded") continue;

    totalPods += 1;
    const containers = pod.status?.containerStatuses ?? [];
    const initContainers = pod.status?.initContainerStatuses ?? [];
    const restarts = [...initContainers, ...containers].reduce(
      (sum, c) => sum + (c.restartCount ?? 0),
      0,
    );
    totalRestarts += restarts;

    const readyCount = containers.filter((c) => c.ready).length;
    const allReady = containers.length > 0 && readyCount === containers.length;
    if (phase === "Running" && allReady) {
      healthyPods += 1;
      continue;
    }

    const createdMs = Date.parse(pod.metadata?.creationTimestamp ?? "");
    const ageMs = Number.isFinite(createdMs) ? nowMs - createdMs : Number.POSITIVE_INFINITY;
    const reason =
      containerReason(initContainers) ??
      containerReason(containers) ??
      pod.status?.reason ??
      (phase === "Running" ? "NotReady" : phase);
    const transient =
      ageMs < STARTUP_GRACE_MS &&
      (reason === "ContainerCreating" ||
        reason === "PodInitializing" ||
        reason === "Pending" ||
        reason === "NotReady");

    issues.push({
      namespace: pod.metadata?.namespace ?? "default",
      name: pod.metadata?.name ?? "unknown",
      phase,
      reason,
      restarts,
      ready: `${readyCount}/${containers.length}`,
      alertable: !transient,
    });
  }

  issues.sort((a, b) => `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`));
  return { totalPods, healthyPods, totalRestarts, issues };
}

export function readDiskUsage(disks: readonly K8sDiskSetting[]): K8sDiskUsage[] {
  const results: K8sDiskUsage[] = [];
  for (const { label, path } of disks) {
    try {
      const stat = fs.statfsSync(path);
      const total = stat.blocks * stat.bsize;
      if (total <= 0) continue;
      const avail = stat.bavail * stat.bsize;
      const used = total - stat.bfree * stat.bsize;
      results.push({
        label,
        path,
        usedPercent: Math.min(100, Math.round((used / total) * 100)),
        availGb: Number((avail / 1e9).toFixed(1)),
        totalGb: Number((total / 1e9).toFixed(1)),
      });
    } catch {
      // Skip paths that are not mounted in the current environment.
    }
  }
  return results;
}

export function k8sGetJson<T>(
  apiUrl: string,
  endpoint: string,
  token: string,
  ca: string | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      new URL(endpoint, apiUrl),
      {
        ca,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      async (response) => {
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of response) chunks.push(chunk as Buffer);
          if (response.statusCode !== 200) throw new HttpStatusError(response.statusCode ?? 0);
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
        } catch (err) {
          reject(err);
        }
      },
    );
    request.on("error", reject);
  });
}

export interface K8sSnapshot {
  nodes: RawK8sNode[];
  metrics: RawK8sNodeMetric[];
  pods: RawK8sPod[];
  disks: K8sDiskUsage[];
}

export async function fetchK8sSnapshot(settings: K8sSettings): Promise<K8sSnapshot> {
  const token = fs.readFileSync(settings.tokenFile, "utf8").trim();
  const ca = settings.caFile ? fs.readFileSync(settings.caFile, "utf8") : undefined;

  const [nodeList, podList, metricList] = await Promise.all([
    k8sGetJson<{ items?: RawK8sNode[] }>(settings.apiUrl, "/api/v1/nodes", token, ca),
    k8sGetJson<{ items?: RawK8sPod[] }>(settings.apiUrl, "/api/v1/pods", token, ca),
    k8sGetJson<{ items?: RawK8sNodeMetric[] }>(
      settings.apiUrl,
      "/apis/metrics.k8s.io/v1beta1/nodes",
      token,
      ca,
    ).catch(() => ({ items: [] })),
  ]);

  return {
    nodes: nodeList.items ?? [],
    metrics: metricList.items ?? [],
    pods: podList.items ?? [],
    disks: readDiskUsage(settings.diskPaths),
  };
}
