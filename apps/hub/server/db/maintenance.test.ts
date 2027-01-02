import assert from "node:assert/strict";
import { test } from "node:test";
import { ExpoPushSink } from "../expo-push.js";
import { PostgresAuthStore } from "./auth-store.js";
import { pruneDatabase } from "./maintenance.js";
import { PostgresPushTicketStore } from "./push-ticket-store.js";
import { PostgresPushTokenStore } from "./push-token-store.js";
import {
  activityEvents,
  expoPushTickets,
  notifications,
  solarDays,
  solarSamples,
  thermostatEvents,
  userAlertSnoozes,
} from "./schema.js";
import { openTestDb } from "./test-db.js";

const DAY_MS = 24 * 60 * 60_000;

test("pruneDatabase enforces retention cutoffs at boundaries and preserves solar_days", async (t) => {
  const { db } = await openTestDb(t);
  const now = new Date("2026-12-30T12:00:00Z");
  const atOffset = (daysAgo: number, deltaMs = 0) =>
    new Date(now.getTime() - daysAgo * DAY_MS + deltaMs);

  // Activity: default 90 days. One 1ms older (pruned), one exactly at boundary (kept).
  await db.insert(activityEvents).values([
    {
      id: "act-old",
      occurredAt: atOffset(90, -1),
      source: "matter",
      category: "home",
      title: "Old",
      tone: "ok",
    },
    {
      id: "act-boundary",
      occurredAt: atOffset(90, 0),
      source: "matter",
      category: "home",
      title: "Boundary",
      tone: "ok",
    },
  ]);

  // Notifications: 90 days.
  await db.insert(notifications).values([
    {
      id: "not-old",
      sentAt: atOffset(91),
      mode: "speak",
      device: "Echo",
      message: "Old",
      urgent: false,
      status: "sent",
      source: "http",
    },
    {
      id: "not-recent",
      sentAt: atOffset(10),
      mode: "speak",
      device: "Echo",
      message: "Recent",
      urgent: false,
      status: "sent",
      source: "http",
    },
  ]);

  // Thermostat events: 365 days.
  await db.insert(thermostatEvents).values([
    {
      occurredAt: atOffset(366),
      kind: "mode",
      fromValue: "off",
      toValue: "heat",
      source: "hub",
    },
    {
      occurredAt: atOffset(100),
      kind: "mode",
      fromValue: "heat",
      toValue: "cool",
      source: "hub",
    },
  ]);

  // Solar samples: 30 days; solar_days: kept indefinitely.
  await db.insert(solarSamples).values([
    { sampledAt: atOffset(30, -1000), productionKw: 1.0 },
    { sampledAt: atOffset(30, 0), productionKw: 2.0 },
  ]);
  await db.insert(solarDays).values({
    series: "sunpower",
    day: "2020-01-01",
    startKwh: 100,
    endKwh: 120,
    complete: true,
  });

  const first = await pruneDatabase(db, undefined, now);
  assert.deepEqual(first, {
    activityEvents: 1,
    notifications: 1,
    thermostatEvents: 1,
    solarSamples: 1,
    alertSnoozes: 0,
  });

  assert.deepEqual(
    (await db.select({ id: activityEvents.id }).from(activityEvents)).map((r) => r.id),
    ["act-boundary"],
  );
  assert.deepEqual(
    (await db.select({ id: notifications.id }).from(notifications)).map((r) => r.id),
    ["not-recent"],
  );
  assert.equal((await db.select().from(thermostatEvents)).length, 1);
  assert.equal((await db.select().from(solarSamples)).length, 1);
  assert.equal((await db.select().from(solarDays)).length, 1);

  // Idempotent on repeat run.
  const second = await pruneDatabase(db, undefined, now);
  assert.deepEqual(second, {
    activityEvents: 0,
    notifications: 0,
    thermostatEvents: 0,
    solarSamples: 0,
    alertSnoozes: 0,
  });
});

test("pruneDatabase deletes snoozes that have run out and keeps the rest", async (t) => {
  t.mock.method(console, "log", () => {});
  const { db } = await openTestDb(t);
  const now = new Date("2026-12-30T12:00:00Z");
  const auth = new PostgresAuthStore(db);
  const { id: userId } = await auth.upsertUserFromOidc({ sub: "max", name: "max", role: "member" });
  const row = (scope: string, offsetMs: number) => ({
    userId,
    alertId: "frigate/doorbell",
    scope,
    snoozedUntil: new Date(now.getTime() + offsetMs),
  });
  await db.insert(userAlertSnoozes).values([row("past", -1), row("now", 0), row("later", 1)]);

  assert.equal((await pruneDatabase(db, undefined, now)).alertSnoozes, 2);
  assert.deepEqual(
    (await db.select().from(userAlertSnoozes)).map(({ scope }) => scope),
    ["later"],
  );
});

test("ExpoPushSink persists tickets across restarts, removes DeviceNotRegistered tokens, and expires old tickets", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
  const { db } = await openTestDb(t);

  let nowMs = Date.parse("2026-12-30T12:00:00Z");
  const auth = new PostgresAuthStore(db, () => nowMs);
  const tokenStore = new PostgresPushTokenStore(db, () => nowMs);
  const ticketStore = new PostgresPushTicketStore(db);

  const user = await auth.upsertUserFromOidc({ sub: "alice", name: "Alice", role: "admin" });
  const sess = await auth.createSession({ userId: user.id, kind: "bearer", ttlMs: 48 * 3_600_000 });
  await tokenStore.upsertToken({
    token: "ExponentPushToken[keep]",
    userId: user.id,
    sessionId: sess.sessionId,
    platform: "ios",
  });
  await tokenStore.upsertToken({
    token: "ExponentPushToken[stale]",
    userId: user.id,
    sessionId: sess.sessionId,
    platform: "android",
  });

  // Instance 1 sends messages and persists tickets (then simulates pod restart).
  const sendSink = new ExpoPushSink(tokenStore, {
    tickets: ticketStore,
    now: () => nowMs,
    fetchImpl: async () =>
      Response.json({
        data: [
          { status: "ok", id: "ticket-keep" },
          { status: "ok", id: "ticket-stale" },
        ],
      }),
  });
  await sendSink.send({ title: "Hi", body: "Test", data: { url: "/" } }, () => true);

  const savedTickets = await db.select().from(expoPushTickets);
  assert.equal(savedTickets.length, 2);

  // Also insert an already-expired (>24h) ticket to verify cleanup.
  await ticketStore.saveTickets([
    {
      ticketId: "ticket-expired",
      token: "ExponentPushToken[old]",
      platform: "ios",
      sentAt: new Date(nowMs - 25 * 3_600_000),
      checkAfter: new Date(nowMs - 24 * 3_600_000),
    },
  ]);

  // Instance 2 (after restart) runs before check_after: only expires >24h ticket, doesn't call Expo.
  const receiptCalls: unknown[] = [];
  const restartedSink = new ExpoPushSink(tokenStore, {
    tickets: ticketStore,
    now: () => nowMs,
    fetchImpl: async (_input, init) => {
      receiptCalls.push(JSON.parse(String(init?.body)));
      return Response.json({
        data: {
          "ticket-keep": { status: "ok" },
          "ticket-stale": {
            status: "error",
            message: "gone",
            details: { error: "DeviceNotRegistered" },
          },
        },
      });
    },
  });

  await restartedSink.processDueReceipts();
  assert.equal(receiptCalls.length, 0);
  assert.equal((await db.select().from(expoPushTickets)).length, 2);

  // Advance 15 minutes so persisted tickets are due.
  nowMs += 15 * 60_000;
  await restartedSink.processDueReceipts();
  assert.equal(receiptCalls.length, 1);

  // Checked tickets deleted, stale device token unregistered, healthy token preserved.
  assert.equal((await db.select().from(expoPushTickets)).length, 0);
  const remaining = await tokenStore.listActiveRecipients();
  assert.deepEqual(
    remaining.map((r) => r.token),
    ["ExponentPushToken[keep]"],
  );
});

test("late DeviceNotRegistered receipt does not delete a freshly re-registered push token", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
  const { db } = await openTestDb(t);

  let nowMs = Date.parse("2026-12-30T12:00:00Z");
  const auth = new PostgresAuthStore(db, () => nowMs);
  const tokenStore = new PostgresPushTokenStore(db, () => nowMs);
  const ticketStore = new PostgresPushTicketStore(db);

  const user = await auth.upsertUserFromOidc({ sub: "bob", name: "Bob", role: "admin" });
  const sess = await auth.createSession({ userId: user.id, kind: "bearer", ttlMs: 48 * 3_600_000 });
  await tokenStore.upsertToken({
    token: "ExponentPushToken[reregistered]",
    userId: user.id,
    sessionId: sess.sessionId,
    platform: "ios",
  });

  // Send at 12:00.
  const sentAt = new Date(nowMs);
  await ticketStore.saveTickets([
    {
      ticketId: "t-old",
      token: "ExponentPushToken[reregistered]",
      platform: "ios",
      sentAt,
      checkAfter: new Date(nowMs + 15 * 60_000),
    },
  ]);

  // Device re-registers the same token at 12:05 (after sentAt).
  nowMs += 5 * 60_000;
  await tokenStore.upsertToken({
    token: "ExponentPushToken[reregistered]",
    userId: user.id,
    sessionId: sess.sessionId,
    platform: "ios",
  });

  // Receipt arrives at 12:15 reporting DeviceNotRegistered from the 12:00 send.
  nowMs += 10 * 60_000;
  const sink = new ExpoPushSink(tokenStore, {
    tickets: ticketStore,
    now: () => nowMs,
    fetchImpl: async () =>
      Response.json({
        data: {
          "t-old": { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        },
      }),
  });
  await sink.processDueReceipts();

  // Re-registered token must still be present.
  const active = await tokenStore.listActiveRecipients();
  assert.deepEqual(
    active.map((r) => r.token),
    ["ExponentPushToken[reregistered]"],
  );
});

test("ExpoPushSink.stop waits for an in-flight receipt check to settle", async (t) => {
  const { db } = await openTestDb(t);
  const tokenStore = new PostgresPushTokenStore(db);
  const ticketStore = new PostgresPushTicketStore(db);
  const nowMs = Date.parse("2026-12-30T12:00:00Z");

  await ticketStore.saveTickets([
    {
      ticketId: "ticket-inflight",
      token: "ExponentPushToken[keep]",
      platform: "ios",
      sentAt: new Date(nowMs - 20 * 60_000),
      checkAfter: new Date(nowMs - 5 * 60_000),
    },
  ]);

  let releaseFetch!: () => void;
  let fetchStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    fetchStarted = resolve;
  });
  const sink = new ExpoPushSink(tokenStore, {
    tickets: ticketStore,
    now: () => nowMs,
    fetchImpl: async () => {
      fetchStarted();
      await new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });
      return Response.json({ data: { "ticket-inflight": { status: "ok" } } });
    },
  });

  const checkPromise = sink.processDueReceipts();
  await started;

  let stopResolved = false;
  const stopPromise = sink.stop().then(() => {
    stopResolved = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(stopResolved, false);

  releaseFetch();
  await Promise.all([checkPromise, stopPromise]);
  assert.equal(stopResolved, true);
  assert.equal((await db.select().from(expoPushTickets)).length, 0);
});
