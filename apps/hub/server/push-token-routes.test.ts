import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { PostgresPushTokenStore } from "./db/push-token-store.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus } from "./events.js";
import { Notifier } from "./notifier.js";
import { PluginHost } from "./plugin-host.js";
import { createMemoryStore } from "./store.js";

const URL_PATH = "/api/devices/push-token";
const TOKEN = "ExponentPushToken[phone]";

async function setup(t: TestContext, { withStore = true } = {}) {
  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const pushTokens = new PostgresPushTokenStore(db);
  const notifier = new Notifier();
  const host = new PluginHost({
    events: new EventBus(),
    mqtt: null,
    store: () => createMemoryStore(),
    notify: (request) => notifier.send(request),
  });
  const app = createApp({
    config,
    host,
    notifier,
    authStore,
    pushTokens: withStore ? pushTokens : undefined,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });
  const signIn = async (name: string) => {
    const user = await authStore.upsertUserFromOidc({ sub: name, name, role: "member" });
    const session = { userId: user.id, kind: "bearer", ttlMs: 60_000 } as const;
    return { userId: user.id, bearer: (await authStore.createSession(session)).token };
  };
  const send = (method: string, bearer: string | null, body?: unknown, query = "") =>
    app.request(`${URL_PATH}${query}`, {
      method,
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const owners = async () =>
    (await pushTokens.listActiveRecipients()).map(({ token, userId }) => [token, userId]);
  return { app, pushTokens, signIn, send, owners };
}

async function readSnapshotToken(response: Response): Promise<string> {
  const body = (await response.json()) as { ok: boolean; snapshotToken: string };
  assert.deepEqual(body, { ok: true, snapshotToken: body.snapshotToken });
  assert.equal(typeof body.snapshotToken, "string");
  assert.notEqual(body.snapshotToken, "");
  return body.snapshotToken;
}

test("registering a device needs a user session and storage", async (t) => {
  const { send, signIn, owners } = await setup(t);
  const body = { token: TOKEN, platform: "ios" };
  for (const method of ["POST", "DELETE"]) {
    assert.equal((await send(method, null, body)).status, 401);
    assert.equal((await send(method, "secret", body)).status, 400);
  }
  assert.deepEqual(await owners(), []);

  const { bearer } = await signIn("alice");
  assert.equal((await send("POST", bearer, body)).status, 200);

  const bare = await setup(t, { withStore: false });
  const guest = await bare.signIn("alice");
  assert.equal((await bare.send("POST", guest.bearer, body)).status, 400);
  assert.equal((await bare.send("DELETE", guest.bearer, body)).status, 400);
});

test("registration rejects malformed devices", async (t) => {
  const { send, signIn, owners } = await setup(t);
  const { bearer } = await signIn("alice");
  for (const body of [
    undefined,
    {},
    { token: TOKEN },
    { token: TOKEN, platform: "web" },
    { token: "abc", platform: "ios" },
    { token: "ExponentPushToken[]", platform: "ios" },
    { token: "ExponentPushToken[a b]", platform: "ios" },
    { token: TOKEN, platform: "ios", deviceName: 5 },
    { token: TOKEN, platform: "ios", capabilities: "actions-v1" },
    { token: TOKEN, platform: "ios", capabilities: ["actions-v2"] },
    { token: TOKEN, platform: "ios", capabilities: ["actions-v1", 5] },
    { token: TOKEN, platform: "ios", capabilities: Array(17).fill("actions-v1") },
  ]) {
    assert.equal((await send("POST", bearer, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await send("DELETE", bearer, {})).status, 400);
  assert.equal((await send("DELETE", bearer, { token: TOKEN }, "?token=")).status, 400);
  assert.deepEqual(await owners(), []);
});

test("a device says what its build can do, or nothing", async (t) => {
  const { pushTokens, send, signIn } = await setup(t);
  const { bearer } = await signIn("alice");
  const register = async (extra: object) => {
    const body = { token: TOKEN, platform: "android", ...extra };
    await readSnapshotToken(await send("POST", bearer, body));
    return (await pushTokens.listActiveRecipients())[0].capabilities;
  };
  assert.deepEqual(await register({ capabilities: ["android-native-fcm", "actions-v1"] }), [
    "actions-v1",
    "android-native-fcm",
  ]);
  assert.deepEqual(await register({}), []);
  assert.deepEqual(await register({ capabilities: [] }), []);
});

test("users remove only their own devices", async (t) => {
  const { send, signIn, owners } = await setup(t);
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const register = async (token: string) => {
    const body = { token, platform: "android", deviceName: "Pixel" };
    await readSnapshotToken(await send("POST", alice.bearer, body));
  };
  await register(TOKEN);
  await register("ExpoPushToken[tablet]");

  assert.deepEqual(await (await send("DELETE", bob.bearer, { token: TOKEN })).json(), { ok: true });
  assert.equal((await owners()).length, 2);

  assert.equal((await send("DELETE", alice.bearer, { token: TOKEN })).status, 200);
  assert.deepEqual(await owners(), [["ExpoPushToken[tablet]", alice.userId]]);
  const query = `?token=${encodeURIComponent("ExpoPushToken[tablet]")}`;
  assert.equal((await send("DELETE", alice.bearer, undefined, query)).status, 200);
  assert.deepEqual(await owners(), []);
});

test("the snapshot token identifies the device but does not sign in", async (t) => {
  const { app, pushTokens, send, signIn } = await setup(t);
  const { bearer, userId } = await signIn("alice");
  const body = { token: TOKEN, platform: "ios" };
  const snapshotToken = await readSnapshotToken(await send("POST", bearer, body));

  assert.deepEqual(await pushTokens.validateSnapshotToken(snapshotToken), {
    userId,
    role: "member",
    groups: [],
    platform: "ios",
  });

  const asBearer = { authorization: `Bearer ${snapshotToken}` };
  const asCookie = { cookie: `hub_session=${snapshotToken}` };
  for (const url of ["/api/status", "/api/plugins/example/snapshot"]) {
    for (const headers of [asBearer, asCookie]) {
      assert.equal((await app.request(url, { headers })).status, 401, url);
    }
  }
  assert.equal((await send("POST", snapshotToken, body)).status, 401);
  assert.equal(
    (await app.request("/api/status", { headers: { authorization: `Bearer ${bearer}` } })).status,
    200,
  );
});
