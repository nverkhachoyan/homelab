import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { AlertSnoozes } from "./alert-snoozes.js";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { PostgresPushTokenStore } from "./db/push-token-store.js";
import { users } from "./db/schema.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus } from "./events.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import type { PluginParts } from "./plugin.js";
import { PluginHost } from "./plugin-host.js";
import { createMemoryStore } from "./store.js";
import type { AlertSettings, HubStatus, UserRole } from "./types.js";

const MINUTE = 60_000;
const SNOOZE = "/api/alerts/snooze";
const DISMISS = "/api/alerts/dismiss";
const OIDC = `
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`;

const alert = (id: string) => ({ id, title: id, detail: "" });

/** With and without OIDC, which put the sign-in check in front of different paths. */
async function setup(t: TestContext, { oidc = true } = {}) {
  const { hub: config } = parseConfig(
    `apiToken: secret\ndatabase: { url: postgres://unused }\n${oidc ? OIDC : ""}`,
  );
  const { db } = await openTestDb(t);
  const clock = { ms: Date.now() };
  const now = () => clock.ms;
  const authStore = new PostgresAuthStore(db, now);
  const pushTokens = new PostgresPushTokenStore(db, now);
  const unlocks: string[] = [];
  const plugins: Record<string, PluginParts> = {
    frigate: {
      alerts: () => ["The camera is offline."],
      phoneAlerts: [alert("doorbell"), alert("people")],
    },
    "gate-lock": {
      alerts: () => ["The gate is open."],
      phoneAlerts: [alert("unlocked")],
      routes(app) {
        app.get("/status", (c) => c.json({ locked: true }));
        app.post("/unlock", (c) => {
          unlocks.push(c.req.path);
          return c.json({ ok: true });
        });
      },
    },
  };
  const notifier = new Notifier();
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request) => notifier.send(request),
    },
    async (id) => ({ settings: z.object({}), setup: () => plugins[id] }),
  );
  await host.loadAll({ frigate: {}, "gate-lock": {} });
  const permissions = new PermissionManager(Object.keys(plugins), config.links);
  const allowMembers = (frigate: "none" | "read") =>
    permissions.updateMemberPermissions({
      ...permissions.getMemberPermissions(),
      plugins: { frigate, "gate-lock": "none" },
    });
  allowMembers("read");
  const app = createApp({
    config,
    host,
    notifier,
    authStore,
    pushTokens,
    permissions,
    alertSnoozes: new AlertSnoozes({ now }),
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });

  const send = (bearer: string, method: string, url: string, body?: unknown) =>
    app.request(url, {
      method,
      headers: { authorization: `Bearer ${bearer}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const signIn = async (name: string, role: UserRole = "member") => {
    const user = await authStore.upsertUserFromOidc({ sub: name, name, role });
    const session = await authStore.createSession({
      userId: user.id,
      kind: "bearer",
      ttlMs: 60 * MINUTE,
    });
    const bearer = session.token;
    const register = async () => {
      const body = { token: `ExponentPushToken[${name}]`, platform: "ios" };
      const response = await send(bearer, "POST", "/api/devices/push-token", body);
      assert.equal(response.status, 200);
      return ((await response.json()) as { snapshotToken: string }).snapshotToken;
    };
    return { userId: user.id, bearer, register, device: await register() };
  };
  const getSettings = async (bearer: string) =>
    (await (await send(bearer, "GET", "/api/alert-settings")).json()) as AlertSettings;
  const snoozed = async (bearer: string) =>
    ((await getSettings(bearer)).snoozes ?? []).map(({ alertId, scope }) => [alertId, scope]);
  const getAlerts = async (bearer: string) =>
    ((await (await send(bearer, "GET", "/api/status")).json()) as HubStatus).alerts;
  const until = (minutes: number) => new Date(clock.ms + minutes * MINUTE).toISOString();

  return {
    app,
    db,
    authStore,
    clock,
    unlocks,
    allowMembers,
    send,
    signIn,
    getSettings,
    snoozed,
    getAlerts,
    until,
  };
}

test("snoozing lasts 15 minutes unless told otherwise, and shows in the settings", async (t) => {
  const { send, signIn, getSettings, until, clock } = await setup(t);
  const max = await signIn("max");
  const before = await getSettings(max.bearer);
  assert.equal("snoozes" in before, false);

  const response = await send(max.bearer, "POST", SNOOZE, { alertId: "frigate/doorbell" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    alertId: "frigate/doorbell",
    scope: "",
    snoozedUntil: until(15),
  });
  const camera = { alertId: "frigate/people", scope: "  front_door ", durationMinutes: 480 };
  assert.deepEqual(await (await send(max.bearer, "POST", SNOOZE, camera)).json(), {
    ok: true,
    alertId: "frigate/people",
    scope: "front_door",
    snoozedUntil: until(480),
  });

  const settings = await getSettings(max.bearer);
  assert.deepEqual(settings, {
    alerts: before.alerts.map((item) =>
      item.id === "frigate/doorbell" ? { ...item, snoozedUntil: until(15) } : item,
    ),
    snoozes: [
      { alertId: "frigate/doorbell", snoozedUntil: until(15) },
      { alertId: "frigate/people", scope: "front_door", snoozedUntil: until(480) },
    ],
  });
  const patched = await send(max.bearer, "PATCH", "/api/alert-settings", {});
  assert.deepEqual(await patched.json(), settings);

  // The session lasts an hour, so only the shorter snooze is outlived here.
  clock.ms += 15 * MINUTE;
  const later = await getSettings(max.bearer);
  assert.deepEqual(later.alerts, before.alerts);
  assert.equal(later.snoozes?.length, 1);
});

test("a snooze needs a person, an alert that is meant for them, and sane values", async (t) => {
  const { send, signIn, snoozed, allowMembers } = await setup(t);
  const max = await signIn("max");
  const alertId = "frigate/doorbell";
  assert.equal((await send("secret", "POST", SNOOZE, { alertId })).status, 400);
  assert.equal((await send("secret", "DELETE", SNOOZE, { alertId })).status, 400);
  assert.equal((await send("nobody", "POST", SNOOZE, { alertId })).status, 401);
  for (const body of [
    undefined,
    {},
    { alertId: "" },
    { alertId: "x".repeat(129) },
    { alertId: "frigate/nothing" },
    { alertId: "gate-lock/unlocked" },
    { alertId: "problems/urgent" },
    { alertId, durationMinutes: 0 },
    { alertId, durationMinutes: 481 },
    { alertId, durationMinutes: 1.5 },
    { alertId, durationMinutes: "15" },
    { alertId, scope: 5 },
    { alertId, scope: "x".repeat(65) },
    { alertId, scope: "front\u0000door" },
  ]) {
    const response = await send(max.bearer, "POST", SNOOZE, body);
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  assert.deepEqual(await snoozed(max.bearer), []);
  for (const durationMinutes of [1, 480]) {
    const body = { alertId, durationMinutes };
    assert.equal((await send(max.bearer, "POST", SNOOZE, body)).status, 200);
  }

  allowMembers("none");
  assert.equal((await send(max.bearer, "POST", SNOOZE, { alertId })).status, 400);
  assert.deepEqual(await snoozed(max.bearer), [], "not shown without access");
  assert.equal((await send(max.bearer, "DELETE", SNOOZE, { alertId })).status, 200);
  allowMembers("read");
  assert.deepEqual(await snoozed(max.bearer), [], "but still cleared");
});

test("people snooze and clear only their own, by body or by query", async (t) => {
  const { send, signIn, snoozed } = await setup(t);
  const [max, sam] = [await signIn("max"), await signIn("sam")];
  const alertId = "frigate/doorbell";
  for (const { bearer } of [max, sam]) {
    await send(bearer, "POST", SNOOZE, { alertId });
    await send(bearer, "POST", SNOOZE, { alertId, scope: "front_door" });
  }
  const both = [
    [alertId, undefined],
    [alertId, "front_door"],
  ];
  assert.deepEqual(await snoozed(max.bearer), both);

  assert.equal((await send(max.bearer, "DELETE", SNOOZE, { alertId })).status, 200);
  assert.deepEqual(await snoozed(max.bearer), [[alertId, "front_door"]]);
  const query = `${SNOOZE}?alertId=${encodeURIComponent(alertId)}&scope=front_door`;
  assert.deepEqual(await (await send(max.bearer, "DELETE", query)).json(), { ok: true });
  assert.deepEqual(await snoozed(max.bearer), []);
  assert.deepEqual(await snoozed(sam.bearer), both);

  assert.equal((await send(max.bearer, "DELETE", SNOOZE, {})).status, 400);
  assert.equal((await send(max.bearer, "DELETE", `${SNOOZE}?alertId=`)).status, 400);
});

for (const oidc of [true, false]) {
  const mode = oidc ? "with OIDC" : "without OIDC";

  test(`a notification credential snoozes only what its user may, ${mode}`, async (t) => {
    const { send, signIn, snoozed } = await setup(t, { oidc });
    const [ada, max] = [await signIn("ada", "admin"), await signIn("max")];

    for (const alertId of ["frigate/doorbell", "gate-lock/unlocked", "problems/urgent"]) {
      assert.equal((await send(ada.device, "POST", SNOOZE, { alertId })).status, 200, alertId);
    }
    assert.equal((await snoozed(ada.bearer)).length, 3);
    assert.deepEqual(await snoozed(max.bearer), []);

    assert.equal(
      (await send(max.device, "POST", SNOOZE, { alertId: "frigate/people" })).status,
      200,
    );
    for (const alertId of ["gate-lock/unlocked", "problems/urgent", "problems/other"]) {
      assert.equal((await send(max.device, "POST", SNOOZE, { alertId })).status, 400, alertId);
    }
    assert.deepEqual(await snoozed(max.bearer), [["frigate/people", undefined]]);
  });

  test(`a notification credential dismisses only what its user can see, ${mode}`, async (t) => {
    const { send, signIn, getAlerts } = await setup(t, { oidc });
    const [ada, max] = [await signIn("ada", "admin"), await signIn("max")];
    const [camera, gate] = await getAlerts(ada.bearer);
    const messages = async (bearer: string) =>
      (await getAlerts(bearer)).map(({ message }) => message);

    assert.equal((await send(max.device, "POST", DISMISS, { id: gate.id })).status, 200);
    assert.equal((await send(max.device, "POST", DISMISS, { id: camera.id })).status, 200);
    assert.deepEqual(await messages(max.bearer), []);
    assert.deepEqual(await messages(ada.bearer), ["The camera is offline.", "The gate is open."]);

    assert.equal((await send(ada.device, "POST", DISMISS, { id: gate.id })).status, 200);
    assert.deepEqual(await messages(ada.bearer), ["The camera is offline."]);
  });

  test(`a notification credential is refused everywhere else, ${mode}`, async (t) => {
    const { app, send, signIn, snoozed, unlocks } = await setup(t, { oidc });
    const ada = await signIn("ada", "admin");
    const alertId = "frigate/doorbell";
    await send(ada.bearer, "POST", SNOOZE, { alertId });
    const push = { token: "ExponentPushToken[ada]", platform: "ios" };

    const refused: Array<[string, string, unknown?]> = [
      ["POST", "/api/plugins/gate-lock/unlock", {}],
      ["GET", "/api/plugins/gate-lock/status"],
      ["GET", "/api/admin/overview"],
      ["GET", "/api/status"],
      ["GET", "/api/alert-settings"],
      ["PATCH", "/api/alert-settings", { [alertId]: false }],
      ["DELETE", SNOOZE, { alertId }],
      ["DELETE", `${SNOOZE}?alertId=${encodeURIComponent(alertId)}`],
      ["POST", "/api/devices/push-token", push],
      ["DELETE", "/api/devices/push-token", push],
      ["POST", "/speak", { message: "hi" }],
      ["POST", "/announce", { message: "hi" }],
      ["POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
      ["GET", SNOOZE],
      ["PUT", SNOOZE, { alertId }],
      ["GET", DISMISS],
      ["DELETE", DISMISS],
      ["POST", `${SNOOZE}/`, { alertId }],
      ["POST", `${DISMISS}/anything`, { id: "x" }],
    ];
    for (const [method, url, body] of refused) {
      const response = await send(ada.device, method, url, body);
      assert.equal(response.status, 401, `${method} ${url}`);
    }
    assert.deepEqual(unlocks, []);
    assert.deepEqual(await snoozed(ada.bearer), [[alertId, undefined]]);

    // Only as a bearer token: not where a session cookie would go.
    const asCookie = await app.request(SNOOZE, {
      method: "POST",
      headers: { cookie: `hub_session=${ada.device}; __Host-hub_session=${ada.device}` },
      body: JSON.stringify({ alertId }),
    });
    assert.equal(asCookie.status, 401);

    // The same requests reach their routes with the session, so the refusals mean something.
    const unlock = await send(ada.bearer, "POST", "/api/plugins/gate-lock/unlock", {});
    assert.equal(unlock.status, 200);
    assert.equal((await send(ada.bearer, "GET", "/api/admin/overview")).status, 200);
  });
}

test("a notification credential stops working as soon as its device is let go", async (t) => {
  const { db, authStore, clock, send, signIn } = await setup(t);
  const status = async (device: string) => [
    (await send(device, "POST", SNOOZE, { alertId: "frigate/doorbell" })).status,
    (await send(device, "POST", DISMISS, { id: "x" })).status,
  ];
  const works = async (device: string) => assert.deepEqual(await status(device), [200, 200]);
  const refused = async (device: string) => assert.deepEqual(await status(device), [401, 401]);

  const signedOut = await signIn("signedOut");
  const unregistered = await signIn("unregistered");
  const disabled = await signIn("disabled");
  const marked = await signIn("marked");
  const rotated = await signIn("rotated");
  const expired = await signIn("expired");
  for (const person of [signedOut, unregistered, disabled, marked, rotated, expired]) {
    await works(person.device);
  }

  await authStore.revokeSessionByToken(signedOut.bearer);
  await refused(signedOut.device);

  const push = { token: "ExponentPushToken[unregistered]" };
  await send(unregistered.bearer, "DELETE", "/api/devices/push-token", push);
  await refused(unregistered.device);

  await authStore.setUserDisabled(disabled.userId, true);
  await refused(disabled.device);

  // Disabled without the sessions being removed.
  await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, marked.userId));
  await refused(marked.device);

  const replacement = await rotated.register();
  await refused(rotated.device);
  await works(replacement);

  clock.ms += 61 * MINUTE;
  await refused(expired.device);
});
