import assert from "node:assert/strict";
import { test } from "node:test";
import { AlertWatcher, alertKey, createPushSink, type PushMessage } from "./push.js";
import { createMemoryStore } from "./store.js";
import type { HubAlert } from "./types.js";

test("sends notifications to ntfy with title, priority, and optional token", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const sink = createPushSink(
    { type: "ntfy", url: "https://ntfy.example/homelab", token: "tk_123", title: "Hub" },
    async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response("ok", { status: 200 });
    },
  );

  await sink.send({ message: "Power outage", urgent: true, source: "ups" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://ntfy.example/homelab");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.body, "Power outage");
  assert.equal(calls[0].init?.redirect, "error");
  assert.deepEqual(calls[0].init?.headers, {
    Title: "Hub",
    Priority: "high",
    Tags: "warning",
    Authorization: "Bearer tk_123",
  });
});

test("encodes non-ASCII ntfy titles using RFC 2047", async () => {
  const headers: Array<Record<string, string>> = [];
  const sink = createPushSink(
    { type: "ntfy", url: "https://ntfy.example/homelab", title: "Home — Hub" },
    async (_input, init) => {
      headers.push(init?.headers as Record<string, string>);
      return new Response("ok", { status: 200 });
    },
  );

  await sink.send({ message: "Alert", urgent: true, source: "test" });
  assert.match(headers[0].Title, /^=\?UTF-8\?B\?.*\?=$/);
});

test("sends JSON payloads to generic webhooks and surfaces HTTP errors", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let status = 200;
  const sink = createPushSink(
    {
      type: "webhook",
      url: "https://hooks.example/notify",
      token: "secret",
      headers: { "X-Custom": "1" },
    },
    async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response("resp", { status });
    },
  );

  await sink.send({ title: "Alert", message: "Disk 90%", urgent: true, source: "pbs" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.redirect, "error");
  assert.deepEqual(calls[0].init?.headers, {
    "content-type": "application/json",
    "X-Custom": "1",
    Authorization: "Bearer secret",
  });
  const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
  assert.equal(body.title, "Alert");
  assert.equal(body.message, "Disk 90%");
  assert.equal(body.urgent, true);
  assert.equal(body.source, "pbs");

  status = 500;
  await assert.rejects(sink.send({ message: "fail", urgent: false, source: "test" }), /HTTP 500/);
});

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
  const pushed: PushMessage[] = [];
  const sink = { send: async (msg: PushMessage) => void pushed.push(msg) };

  const watcher = new AlertWatcher(() => alerts, sink, "Homelab Hub", { store });
  await watcher.check();
  assert.equal(pushed.length, 0);

  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 6 days." }];
  await watcher.check();
  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 5 days." }];
  await watcher.check();
  assert.equal(pushed.length, 1);

  // Restarting with persisted store does not re-push still-active alerts.
  const restarted = new AlertWatcher(() => alerts, sink, "Homelab Hub", { store });
  await restarted.check();
  assert.equal(pushed.length, 1);

  // Recovery clears active tracking so a later outage notifies again.
  alerts = [];
  await restarted.check();
  alerts = [{ plugin: "media", message: "Real-Debrid premium expires in 4 days." }];
  await restarted.check();
  assert.equal(pushed.length, 2);
});

test("AlertWatcher retries on failure and isolates throwing alert collectors", async (t) => {
  t.mock.method(console, "warn", () => {});
  let attempts = 0;
  let shouldThrow = true;
  const watcher = new AlertWatcher(
    () => {
      if (shouldThrow) throw new Error("plugin bug");
      return [{ plugin: "pbs", message: "Proxmox Backup Server is unreachable." }];
    },
    {
      send: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("network down");
      },
    },
    "Hub",
  );

  await watcher.check();
  assert.equal(attempts, 0);

  shouldThrow = false;
  await watcher.check();
  assert.equal(attempts, 1);
  await watcher.check();
  assert.equal(attempts, 2);
  await watcher.check();
  assert.equal(attempts, 2);
});

test("AlertWatcher keeps quiet alerts in the history without telling anyone", async () => {
  const told: string[] = [];
  const history: string[] = [];
  let alerts: HubAlert[] = [
    { plugin: "gate-lock", message: "Low battery", quiet: true },
    { plugin: "matter", message: "Offline" },
  ];
  const watcher = new AlertWatcher(
    () => alerts,
    { send: async ({ message }) => void told.push(`sink: ${message}`) },
    "Hub",
    {
      pushToMobile: async ({ message }) => void told.push(`phone: ${message}`),
      onTransition: ({ kind, alert }) => void history.push(`${kind}: ${alert.message}`),
    },
  );
  await watcher.check();
  await watcher.check();
  alerts = [];
  await watcher.check();
  assert.deepEqual(told, ["phone: Offline", "sink: Offline"]);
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
  const pushed: PushMessage[] = [];
  const sink = { send: async (msg: PushMessage) => void pushed.push(msg) };

  const first = new AlertWatcher(() => [alert], sink, "Hub", { store });
  await first.check();
  assert.equal(pushed.length, 1);

  // After restart, slow plugin reports no alerts yet for 5 minutes; persisted alert stays active.
  let now = 0;
  let current: HubAlert[] = [];
  const restarted = new AlertWatcher(() => current, sink, "Hub", {
    store,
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
