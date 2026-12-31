import assert from "node:assert/strict";
import { test } from "node:test";
import { PveCluster, type PveResource, parseNodes, parseStorages } from "./cluster.js";

function node(name: string, extra: Partial<PveResource> = {}): PveResource {
  return {
    type: "node",
    node: name,
    status: "online",
    cpu: 0.1,
    mem: 25,
    maxmem: 100,
    disk: 10,
    maxdisk: 100,
    uptime: 60,
    ...extra,
  };
}

function storage(on: string, name: string, extra: Partial<PveResource> = {}): PveResource {
  return {
    type: "storage",
    node: on,
    storage: name,
    status: "available",
    shared: 0,
    disk: 10,
    maxdisk: 100,
    ...extra,
  };
}

test("parses nodes by name, including offline ones and missing totals", () => {
  const nodes = parseNodes([
    node("pve2", {
      status: "offline",
      cpu: undefined,
      mem: undefined,
      maxmem: 0,
      disk: undefined,
      maxdisk: undefined,
      uptime: undefined,
    }),
    node("pve1", { cpu: 0.126 }),
    storage("pve1", "local"),
  ]);
  assert.deepEqual(nodes, [
    {
      name: "pve1",
      online: true,
      cpuPercent: 13,
      memoryUsedBytes: 25,
      memoryTotalBytes: 100,
      memoryPercent: 25,
      diskUsedBytes: 10,
      diskTotalBytes: 100,
      diskPercent: 10,
      uptimeSeconds: 60,
    },
    {
      name: "pve2",
      online: false,
      cpuPercent: null,
      memoryUsedBytes: 0,
      memoryTotalBytes: 0,
      memoryPercent: null,
      diskUsedBytes: 0,
      diskTotalBytes: 0,
      diskPercent: null,
      uptimeSeconds: null,
    },
  ]);
});

test("lists shared storage once, skips empty ones and puts the fullest first", () => {
  const storages = parseStorages([
    storage("pve1", "nas", { shared: 1, status: "unknown", disk: 40 }),
    storage("pve2", "nas", { shared: 1, disk: 50 }),
    storage("pve3", "nas", { shared: 1, disk: 50 }),
    storage("pve1", "local", { disk: 20 }),
    storage("pve2", "local", { disk: 70 }),
    storage("pve1", "off", { maxdisk: 0 }),
    storage("pve1", "gone", { maxdisk: undefined }),
    node("pve1"),
  ]);
  assert.deepEqual(
    storages.map(({ id, usedPercent, shared }) => ({ id, usedPercent, shared })),
    [
      { id: "pve2/local", usedPercent: 70, shared: false },
      { id: "pve2/nas", usedPercent: 50, shared: true },
      { id: "pve1/local", usedPercent: 20, shared: false },
    ],
  );
});

function setup() {
  const pve = { up: true, resources: [node("pve1"), storage("pve1", "local")] };
  const cluster = new PveCluster(
    { url: "https://pve.test", tokenId: "id", tokenSecret: "secret", certificateName: "pve" },
    { debug() {}, info() {}, warn() {}, error() {} },
    async () => {
      if (!pve.up) throw new Error("unreachable");
      return pve.resources;
    },
  );
  const alertsAfterPoll = async () => {
    await cluster.poll();
    return cluster.getAlerts();
  };
  return { pve, alertsAfterPoll };
}

test("alerts about offline nodes and full disks until they recover", async () => {
  const { pve, alertsAfterPoll } = setup();
  assert.deepEqual(await alertsAfterPoll(), []);
  pve.resources = [node("pve1", { status: "offline", disk: undefined })];
  assert.deepEqual(await alertsAfterPoll(), ["Proxmox node pve1 is offline."]);
  pve.resources = [node("pve1", { disk: 85 }), storage("pve1", "local", { disk: 90 })];
  assert.deepEqual(await alertsAfterPoll(), [
    "Proxmox node pve1 root disk is 85% full.",
    "Proxmox storage local (pve1) is 90% full.",
  ]);
  pve.resources = [node("pve1", { disk: 84 }), storage("pve1", "local", { disk: 84 })];
  assert.deepEqual(await alertsAfterPoll(), []);
});

test("alerts after two consecutive failures and clears on recovery", async () => {
  const { pve, alertsAfterPoll } = setup();
  pve.up = false;
  assert.deepEqual(await alertsAfterPoll(), []);
  assert.deepEqual(await alertsAfterPoll(), ["Proxmox VE cluster is unreachable."]);
  pve.up = true;
  assert.deepEqual(await alertsAfterPoll(), []);
});
