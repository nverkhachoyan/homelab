import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { z } from "zod";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus } from "./events.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import type { PluginParts } from "./plugin.js";
import { PluginHost } from "./plugin-host.js";
import { createMemoryStore } from "./store.js";
import type { AlertSettings, UserRole } from "./types.js";

const alert = (id: string) => ({ id, title: id, detail: "" });
const PLUGINS: Record<string, PluginParts> = {
  frigate: { phoneAlerts: [alert("doorbell"), alert("people")] },
  "gate-lock": { phoneAlerts: [alert("unlocked")] },
};

async function setup(t: TestContext) {
  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const notifier = new Notifier();
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request) => notifier.send(request),
    },
    async (id) => ({ settings: z.object({}), setup: () => PLUGINS[id] }),
  );
  await host.loadAll(PLUGINS);
  const permissions = new PermissionManager(Object.keys(PLUGINS), config.links);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: "read", "gate-lock": "none" },
  });
  const app = createApp({
    config,
    host,
    notifier,
    authStore,
    permissions,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });
  const signIn = async (name: string, role: UserRole = "member") => {
    const user = await authStore.upsertUserFromOidc({ sub: name, name, role });
    return (await authStore.createSession({ userId: user.id, kind: "bearer", ttlMs: 60_000 }))
      .token;
  };
  const send = (bearer: string, method: string, url: string, body?: unknown) =>
    app.request(url, {
      method,
      headers: { authorization: `Bearer ${bearer}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const getSettings = async (bearer: string) =>
    (await (await send(bearer, "GET", "/api/alert-settings")).json()) as AlertSettings;
  return { signIn, send, getSettings };
}

const ids = ({ alerts }: AlertSettings) => alerts.map(({ id }) => id);

test("people are offered only the alerts they can get", async (t) => {
  const { signIn, getSettings } = await setup(t);
  assert.deepEqual(ids(await getSettings(await signIn("max"))), [
    "frigate/doorbell",
    "frigate/people",
  ]);
  assert.deepEqual(ids(await getSettings(await signIn("ada", "admin"))), [
    "frigate/doorbell",
    "frigate/people",
    "gate-lock/unlocked",
    "problems/urgent",
    "problems/other",
  ]);
});

test("everyone changes only their own alerts", async (t) => {
  const { signIn, send, getSettings } = await setup(t);
  const [max, sam] = [await signIn("max"), await signIn("sam")];
  const before = await getSettings(sam);
  const saved = await send(max, "PATCH", "/api/alert-settings", { "frigate/people": false });
  assert.equal(saved.status, 200);
  const settings = (await saved.json()) as AlertSettings;
  assert.deepEqual(
    settings.alerts.map(({ enabled }) => enabled),
    [true, false],
  );
  assert.deepEqual(await getSettings(max), settings);
  assert.deepEqual(await getSettings(sam), before);
});

test("alert settings need a person, and an alert that is meant for them", async (t) => {
  const { signIn, send } = await setup(t);
  assert.equal((await send("secret", "GET", "/api/alert-settings")).status, 400);
  assert.equal((await send("nobody", "GET", "/api/alert-settings")).status, 401);
  const max = await signIn("max");
  for (const patch of [
    { "gate-lock/unlocked": false },
    { "problems/other": false },
    { "frigate/people": "sometimes" },
    "nonsense",
  ]) {
    const response = await send(max, "PATCH", "/api/alert-settings", patch);
    assert.equal(response.status, 400, JSON.stringify(patch));
  }
});
