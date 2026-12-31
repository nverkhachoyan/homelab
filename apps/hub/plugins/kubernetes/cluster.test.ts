import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Logger } from "../../server/sdk.js";
import {
  type K8sSettings,
  type K8sSnapshot,
  parseBytes,
  parseCpuCores,
  parseNodes,
  readDiskUsage,
  summarizePods,
} from "./client.js";
import { KubernetesMonitor } from "./cluster.js";

const NOW = Date.parse("2026-12-27T10:20:00Z");
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const settings: K8sSettings = {
  apiUrl: "https://kubernetes.default.svc",
  tokenFile: "/var/run/secrets/kubernetes.io/serviceaccount/token",
  caFile: "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt",
  diskWarnPercent: 85,
  diskPaths: [],
};

test("parses Kubernetes CPU and memory quantities", () => {
  assert.equal(parseCpuCores("4"), 4);
  assert.equal(parseCpuCores("250m"), 0.25);
  assert.equal(Number(parseCpuCores("101328855n")?.toFixed(4)), 0.1013);
  assert.equal(parseCpuCores("invalid"), null);

  assert.equal(parseBytes("1024Ki"), 1024 * 1024);
  assert.equal(parseBytes("16Gi"), 16 * 1024 ** 3);
  assert.equal(parseBytes("500M"), 5e8);
  assert.equal(parseBytes("bad"), null);
});

test("parses node readiness, pressures, CPU/RAM metrics, and pod counts", () => {
  const nodes = parseNodes(
    [
      {
        metadata: { name: "k3s-server-01" },
        status: {
          conditions: [
            { type: "Ready", status: "True" },
            { type: "DiskPressure", status: "True" },
            { type: "MemoryPressure", status: "False" },
          ],
          allocatable: { cpu: "4", memory: "16Gi", pods: "110" },
          nodeInfo: { kubeletVersion: "v1.31.4+k3s1" },
        },
      },
    ],
    [{ metadata: { name: "k3s-server-01" }, usage: { cpu: "1000m", memory: "4Gi" } }],
    [
      { spec: { nodeName: "k3s-server-01" }, status: { phase: "Running" } },
      { spec: { nodeName: "k3s-server-01" }, status: { phase: "Succeeded" } },
    ],
  );

  assert.deepEqual(nodes, [
    {
      name: "k3s-server-01",
      ready: true,
      pressures: ["DiskPressure"],
      cpuPercent: 25,
      memoryPercent: 25,
      memoryUsedGb: 4,
      memoryTotalGb: 16,
      podCount: 1,
      podCapacity: 110,
      kubeletVersion: "v1.31.4+k3s1",
    },
  ]);
});

test("summarizes pod health, ignores completed jobs, and applies startup grace period", () => {
  const summary = summarizePods(
    [
      {
        metadata: {
          name: "hub-1",
          namespace: "automation",
          creationTimestamp: "2026-12-26T00:00:00Z",
        },
        status: {
          phase: "Running",
          containerStatuses: [{ ready: true, restartCount: 0 }],
        },
      },
      {
        metadata: { name: "done-job", namespace: "default" },
        status: { phase: "Succeeded" },
      },
      {
        metadata: {
          name: "deploying-pod",
          namespace: "automation",
          creationTimestamp: new Date(NOW - 30_000).toISOString(),
        },
        status: {
          phase: "Pending",
          containerStatuses: [
            { ready: false, state: { waiting: { reason: "ContainerCreating" } } },
          ],
        },
      },
      {
        metadata: {
          name: "broken-pod",
          namespace: "media",
          creationTimestamp: new Date(NOW - 10 * 60_000).toISOString(),
        },
        status: {
          phase: "Running",
          containerStatuses: [
            { ready: false, restartCount: 7, state: { waiting: { reason: "CrashLoopBackOff" } } },
          ],
        },
      },
    ],
    NOW,
  );

  assert.equal(summary.totalPods, 3);
  assert.equal(summary.healthyPods, 1);
  assert.equal(summary.totalRestarts, 7);
  assert.equal(summary.issues.length, 2);
  assert.deepEqual(summary.issues[0], {
    namespace: "automation",
    name: "deploying-pod",
    phase: "Pending",
    reason: "ContainerCreating",
    restarts: 0,
    ready: "0/1",
    alertable: false,
  });
  assert.deepEqual(summary.issues[1], {
    namespace: "media",
    name: "broken-pod",
    phase: "Running",
    reason: "CrashLoopBackOff",
    restarts: 7,
    ready: "0/1",
    alertable: true,
  });
});

test("KubernetesMonitor raises alerts for node pressure, full disk, and crashing pods", async () => {
  const snapshot: K8sSnapshot = {
    nodes: [
      {
        metadata: { name: "k3s-server-01" },
        status: {
          conditions: [
            { type: "Ready", status: "True" },
            { type: "DiskPressure", status: "True" },
          ],
          allocatable: { cpu: "4", memory: "16Gi", pods: "110" },
        },
      },
    ],
    metrics: [],
    pods: [
      {
        metadata: {
          name: "cloudflared-abc",
          namespace: "cloudflared",
          creationTimestamp: new Date(NOW - 10 * 60_000).toISOString(),
        },
        spec: { nodeName: "k3s-server-01" },
        status: {
          phase: "Running",
          containerStatuses: [
            { ready: false, restartCount: 4, state: { waiting: { reason: "CrashLoopBackOff" } } },
          ],
        },
      },
    ],
    disks: [{ label: "k3s root", path: "/data", usedPercent: 88, availGb: 3.8, totalGb: 32.2 }],
  };

  const monitor = new KubernetesMonitor(settings, log, async () => snapshot);
  await monitor.poll(NOW);

  assert.deepEqual(monitor.getAlerts(), [
    "Kubernetes node k3s-server-01 has DiskPressure.",
    "Kubernetes k3s root disk is 88% full (3.8 GB free).",
    "Kubernetes pod cloudflared/cloudflared-abc is CrashLoopBackOff.",
  ]);
});

test("KubernetesMonitor reports every disk and alerts only on those over the threshold", async () => {
  const root = { label: "k3s root", path: "/data", usedPercent: 40, availGb: 19.3, totalGb: 32.2 };
  const data = {
    label: "k3s data",
    path: "/mnt/longhorn",
    usedPercent: 85,
    availGb: 15,
    totalGb: 100,
  };
  let disks = [root, data];
  const monitor = new KubernetesMonitor(settings, log, async () => ({
    nodes: [],
    metrics: [],
    pods: [],
    disks,
  }));

  await monitor.poll(NOW);
  assert.deepEqual(monitor.getStatus().disks, [root, data]);
  assert.deepEqual(monitor.getAlerts(), ["Kubernetes k3s data disk is 85% full (15 GB free)."]);

  disks = [{ ...root, usedPercent: 91, availGb: 2.9 }, data];
  await monitor.poll(NOW);
  assert.deepEqual(monitor.getAlerts(), [
    "Kubernetes k3s root disk is 91% full (2.9 GB free).",
    "Kubernetes k3s data disk is 85% full (15 GB free).",
  ]);
});

test("readDiskUsage reads real paths and skips missing ones", () => {
  const readable = os.tmpdir();
  const missing = path.join(readable, "hub-disk-usage-does-not-exist");
  const disks = readDiskUsage([
    { label: "missing", path: missing },
    { label: "readable", path: readable },
  ]);

  assert.equal(disks.length, 1);
  const [disk] = disks;
  assert.equal(disk.label, "readable");
  assert.equal(disk.path, readable);
  assert.ok(disk.totalGb > 0);
  assert.ok(disk.availGb >= 0 && disk.availGb <= disk.totalGb);
  assert.ok(disk.usedPercent >= 0 && disk.usedPercent <= 100);
});
