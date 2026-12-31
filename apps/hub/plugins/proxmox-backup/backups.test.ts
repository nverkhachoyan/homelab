import assert from "node:assert/strict";
import { test } from "node:test";
import { BackupServer, type Snapshot, summarizeSnapshots } from "./backups.js";

const NOW_SECONDS = 1_800_000_000;
const HOUR = 3600;

function snapshot(id: string, hoursAgo: number, extra: Partial<Snapshot> = {}): Snapshot {
  return { "backup-id": id, "backup-time": NOW_SECONDS - hoursAgo * HOUR, size: 1, ...extra };
}

test("summarizes finished backups and flags stale or damaged ones", () => {
  const vms = summarizeSnapshots(
    [
      snapshot("100", 30, { comment: "k3s" }),
      snapshot("100", 6, { comment: "k3s" }),
      snapshot("101", 40, { verification: { state: "failed" } }),
      snapshot("101", 1, { size: null }),
    ],
    36,
    NOW_SECONDS * 1000,
  );
  assert.deepEqual(
    vms.map(({ name, count, stale, failedVerification }) => ({
      name,
      count,
      stale,
      failedVerification,
    })),
    [
      { name: "k3s", count: 2, stale: false, failedVerification: false },
      { name: "VM 101", count: 1, stale: true, failedVerification: true },
    ],
  );
});

function setup() {
  const pbs = { up: true, used: 10 };
  const server = new BackupServer(
    {
      url: "https://pbs.test",
      datastore: "main",
      tokenId: "id",
      tokenSecret: "secret",
      certificateName: "pbs",
      staleAfterHours: 36,
    },
    { debug() {}, info() {}, warn() {}, error() {} },
    async (resource) => {
      if (!pbs.up) throw new Error("unreachable");
      return resource === "snapshots" ? [] : { used: pbs.used, total: 100 };
    },
  );
  const alertsAfterPoll = async () => {
    await server.poll();
    return server.getAlerts();
  };
  return { pbs, alertsAfterPoll };
}

test("alerts after consecutive failures, even before the first success", async () => {
  const { pbs, alertsAfterPoll } = setup();
  pbs.up = false;
  assert.deepEqual(await alertsAfterPoll(), []);
  assert.deepEqual(await alertsAfterPoll(), ["Proxmox Backup Server is unreachable."]);
  pbs.up = true;
  assert.deepEqual(await alertsAfterPoll(), []);
});

test("warns about a full datastore until it is freed", async () => {
  const { pbs, alertsAfterPoll } = setup();
  pbs.used = 84;
  assert.deepEqual(await alertsAfterPoll(), []);
  pbs.used = 85;
  assert.deepEqual(await alertsAfterPoll(), ['Backup datastore "main" is 85% full.']);
  pbs.used = 20;
  assert.deepEqual(await alertsAfterPoll(), []);
});
