import assert from "node:assert/strict";
import { test } from "node:test";
import { AlertWatcher, alertKey } from "./push.js";
import { createMemoryStore } from "./store.js";
import type { HubAlert } from "./types.js";

test("alertKey normalizes changing countdowns and percentages", () => {
  assert.equal(
    alertKey({
      plugin: "system",
      message: "TLS certificate for router.lan expires in 29 days (2027-01-10).",
    }),
    alertKey({
      plugin: "system",
      message: "TLS certificate for router.lan expires in 28 days (2027-01-10).",
    }),
  );
  assert.equal(
    alertKey({ plugin: "proxmox-backup", message: 'Backup datastore "main" is 85% full.' }),
    alertKey({ plugin: "proxmox-backup", message: 'Backup datastore "main" is 86% full.' }),
  );
  assert.notEqual(
    alertKey({
      plugin: "system",
      message: "TLS certificate for router.lan expires in 1 day (2027-01-10).",
    }),
    alertKey({
      plugin: "system",
      message: "TLS certificate for router.lan expired on 2027-01-10.",
    }),
  );
});

test("AlertWatcher deduplicates changing countdowns, persists across restarts, and re-pushes after recovery", async () => {
  const store = createMemoryStore<string[]>();
  let alerts: HubAlert[] = [];
  const pushed: HubAlert[] = [];
  const pushToMobile = async (alert: HubAlert) => void pushed.push(alert);

  const watcher = new AlertWatcher(() => alerts, { store, pushToMobile });
  await watcher.check();
  assert.equal(pushed.length, 0);

  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 6 days." }];
  await watcher.check();
  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 5 days." }];
  await watcher.check();
  assert.equal(pushed.length, 1);

  // Restarting with persisted store does not re-push still-active alerts.
  const restarted = new AlertWatcher(() => alerts, { store, pushToMobile });
  await restarted.check();
  assert.equal(pushed.length, 1);

  // Recovery clears active tracking so a later outage notifies again.
  alerts = [];
  await restarted.check();
  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 4 days." }];
  await restarted.check();
  assert.equal(pushed.length, 2);
});

test("AlertWatcher isolates throwing alert collectors", async (t) => {
  t.mock.method(console, "warn", () => {});
  let pushed = 0;
  let shouldThrow = true;
  const watcher = new AlertWatcher(
    () => {
      if (shouldThrow) throw new Error("plugin bug");
      return [{ plugin: "pbs", message: "Proxmox Backup Server is unreachable." }];
    },
    {
      pushToMobile: async () => {
        pushed += 1;
      },
    },
  );

  await watcher.check();
  assert.equal(pushed, 0);

  shouldThrow = false;
  await watcher.check();
  assert.equal(pushed, 1);
  await watcher.check();
  assert.equal(pushed, 1);
});

test("AlertWatcher keeps quiet alerts in the history without telling anyone", async () => {
  const told: string[] = [];
  const history: string[] = [];
  let alerts: HubAlert[] = [
    { plugin: "gate-lock", message: "Low battery", quiet: true },
    { plugin: "matter", message: "Offline" },
  ];
  const watcher = new AlertWatcher(() => alerts, {
    pushToMobile: async ({ message }) => void told.push(`phone: ${message}`),
    onTransition: ({ kind, alert }) => void history.push(`${kind}: ${alert.message}`),
  });
  await watcher.check();
  await watcher.check();
  alerts = [];
  await watcher.check();
  assert.deepEqual(told, ["phone: Offline"]);
  assert.deepEqual(history, [
    "raised: Low battery",
    "raised: Offline",
    "resolved: Low battery",
    "resolved: Offline",
  ]);
});

test("AlertWatcher keeps persisted active alerts during startup settle window until seen or settled", async () => {
  const store = createMemoryStore<string[]>();
  const alert: HubAlert = { plugin: "matter", message: "Blinds offline." };
  const pushed: HubAlert[] = [];
  const pushToMobile = async (item: HubAlert) => void pushed.push(item);

  const first = new AlertWatcher(() => [alert], { store, pushToMobile });
  await first.check();
  assert.equal(pushed.length, 1);

  // After restart, slow plugin reports no alerts yet for 5 minutes; persisted alert stays active.
  let now = 0;
  let current: HubAlert[] = [];
  const restarted = new AlertWatcher(() => current, {
    store,
    pushToMobile,
    now: () => now,
    settleMs: 15 * 60_000,
  });
  await restarted.check();
  now = 5 * 60_000;
  current = [alert];
  await restarted.check();
  assert.equal(pushed.length, 1);

  // Now that it was observed since startup, clearing it resolves it immediately.
  current = [];
  await restarted.check();
  current = [alert];
  await restarted.check();
  assert.equal(pushed.length, 2);
});
