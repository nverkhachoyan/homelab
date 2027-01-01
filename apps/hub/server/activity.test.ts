import assert from "node:assert/strict";
import { test } from "node:test";
import { ActivityLog, notificationToActivity, recordActivityIfEnabled } from "./activity.js";
import { openTestDb } from "./db/test-db.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import type { NotificationLogEntry } from "./types.js";

test("records, filters, caps, and persists activity entries", async (t) => {
  const { db } = await openTestDb(t);
  let changes = 0;
  let tick = Date.parse("2026-12-27T12:00:00Z");
  const activity = new ActivityLog({
    db,
    onChange: () => {
      changes += 1;
    },
    now: () => {
      tick += 1000;
      return tick;
    },
  });

  activity.record("homekit-thermostat", {
    category: "home",
    title: "HVAC started cooling",
    detail: "74°F → 72°F (Hub)",
    tone: "ok",
  });
  activity.record("frigate", {
    category: "security",
    title: "Person detected on front",
    tone: "warn",
  });
  activity.record("kubernetes", {
    category: "system",
    title: "Kubernetes pod media/radarr is CrashLoopBackOff.",
    tone: "err",
  });

  assert.equal(changes, 3);
  assert.equal(activity.list().length, 3);
  assert.equal(activity.list()[0].source, "kubernetes");
  assert.equal(activity.list({ category: "security" }).length, 1);
  assert.equal(activity.list({ source: "homekit-thermostat" })[0].detail, "74°F → 72°F (Hub)");

  // Reloading from the database keeps persisted entries intact.
  await activity.flush();
  const reloaded = new ActivityLog({ db });
  await reloaded.load();
  assert.equal(reloaded.list().length, 3);
  assert.equal(reloaded.list()[2].title, "HVAC started cooling");

  // Caps at 100 entries.
  for (let i = 0; i < 110; i += 1) {
    reloaded.record("test", { category: "system", title: `Event ${i}` });
  }
  assert.equal(reloaded.list({ limit: 200 }).length, 100);
  assert.equal(reloaded.list()[0].title, "Event 109");
  await reloaded.flush();
});

test("seeds empty activity log from existing notification history", () => {
  const notifications: NotificationLogEntry[] = [
    {
      id: "n1",
      mode: "announce",
      device: "Nver's Echo",
      message: "Someone is at the front door",
      urgent: true,
      status: "sent",
      source: "frigate",
      timestamp: "2026-12-27T11:00:00Z",
    },
    {
      id: "n2",
      mode: "speak",
      device: "Nver's Echo",
      message: "Diffuser oil low",
      urgent: false,
      status: "skipped",
      reason: "quiet hours (22-8)",
      source: "vangogh-diffuser",
      timestamp: "2026-12-27T08:00:00Z",
    },
  ];
  const activity = new ActivityLog();
  activity.seedFromNotifications(notifications);
  assert.equal(activity.list().length, 2);
  assert.deepEqual(notificationToActivity(notifications[0]), {
    timestamp: "2026-12-27T11:00:00Z",
    source: "frigate",
    category: "notify",
    title: "Someone is at the front door",
    detail: "Announced on Nver's Echo",
    tone: "ok",
  });
  assert.equal(activity.list()[1].tone, "muted");
});

test("query filters excluded sources and system category before applying limit", async (t) => {
  const { db } = await openTestDb(t);
  let tick = Date.parse("2026-12-30T10:00:00Z");
  const activity = new ActivityLog({
    db,
    now: () => {
      tick += 1000;
      return tick;
    },
  });

  activity.record("matter", { category: "home", title: "Blind opened" });
  activity.record("frigate", { category: "security", title: "Person seen" });
  activity.record("kubernetes", { category: "system", title: "Pod restarted" });
  activity.record("proxmox-ve", { category: "home", title: "VM snapshot" });
  await activity.flush();

  const filtered = await activity.query({
    limit: 2,
    excludeSystemCategory: true,
    excludeSources: ["proxmox-ve"],
  });
  assert.deepEqual(
    filtered.map((e) => e.title),
    ["Person seen", "Blind opened"],
  );
});

test("query escapes LIKE wildcards and handles NUL bytes cleanly", async (t) => {
  const { db } = await openTestDb(t);
  const activity = new ActivityLog({ db });
  activity.record("ups", { category: "system", title: "Battery at 50% capacity" });
  activity.record("matter", { category: "home", title: "Blinds opened" });
  await activity.flush();

  const percentMatches = await activity.query({ q: "%" });
  assert.deepEqual(
    percentMatches.map((e) => e.title),
    ["Battery at 50% capacity"],
  );
  assert.deepEqual(await activity.query({ q: "_" }), []);
  assert.deepEqual(await activity.query({ q: "abc\0def" }), []);
});

test("recordActivityIfEnabled never silences security category events when muteActivity is enabled", () => {
  const activity = new ActivityLog();
  const settings = new PluginSettingsManager();
  settings.update("gate-lock", { muteActivity: true });
  settings.update("frigate", { muteActivity: true });
  settings.update("matter", { muteActivity: true });

  assert.equal(
    recordActivityIfEnabled(activity, settings, "matter", {
      category: "home",
      title: "Blinds opened",
    }),
    null,
  );
  assert.equal(
    recordActivityIfEnabled(activity, settings, "frigate", {
      category: "notify",
      title: "Doorbell announcement",
    }),
    null,
  );

  const gateEvent = recordActivityIfEnabled(activity, settings, "gate-lock", {
    category: "security",
    title: "Gate unlocked by Max",
    tone: "warn",
  });
  const frigateEvent = recordActivityIfEnabled(activity, settings, "frigate", {
    category: "security",
    title: "Person on front",
    tone: "warn",
  });
  assert.ok(gateEvent);
  assert.ok(frigateEvent);
  assert.deepEqual(
    activity.list().map((e) => [e.source, e.category, e.title]),
    [
      ["frigate", "security", "Person on front"],
      ["gate-lock", "security", "Gate unlocked by Max"],
    ],
  );
});

test("list and query honor excludeSecurityCategory", async (t) => {
  const { db } = await openTestDb(t);
  let tick = Date.parse("2026-12-30T10:00:00Z");
  const activity = new ActivityLog({
    db,
    now: () => {
      tick += 1000;
      return tick;
    },
  });
  activity.record("matter", { category: "home", title: "Blind opened" });
  activity.record("gate-lock", { category: "security", title: "Gate unlocked" });
  activity.record("custom-sec", { category: "security", title: "Audit event" });
  await activity.flush();

  assert.deepEqual(
    activity.list({ excludeSecurityCategory: true }).map((e) => e.title),
    ["Blind opened"],
  );
  assert.deepEqual(
    (await activity.query({ excludeSecurityCategory: true })).map((e) => e.title),
    ["Blind opened"],
  );
});
