import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { z } from "zod";
import { AlertDismissals, alertId } from "./alert-dismissals.js";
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
import type { HubStatus, UserRole } from "./types.js";

const MINUTE = 60_000;

test("an alert keeps its id while its numbers change, but not when it happens again", () => {
  const solar = (kw: string) =>
    alertId({ plugin: "sunpower", message: `Only 3 panels (${kw} kW).` });
  assert.equal(solar("3.2"), solar("11.0"));
  const disk = (used: number, free: number) =>
    alertId({ plugin: "kubernetes", message: `Disk is ${used}% full (${free} GB free).` });
  assert.equal(disk(91, 12), disk(92, 9.5));
  const missed = (since: string) => alertId({ plugin: "matter", message: "Missed.", since });
  assert.notEqual(missed("2027-01-05T19:00:00Z"), missed("2027-01-06T19:00:00Z"));
});

test("a dismissal lasts until the alert is resolved", () => {
  const alert = { plugin: "matter", message: "Bedroom is unreachable." };
  const id = alertId(alert);
  let now = 0;
  const dismissals = new AlertDismissals({ now: () => now });
  dismissals.dismiss("max", id);
  now = MINUTE;
  dismissals.forgetResolved([]);
  assert.ok(dismissals.isDismissed("max", id), "nothing is known yet right after a start");
  now = 20 * MINUTE;
  dismissals.forgetResolved([alert]);
  assert.ok(dismissals.isDismissed("max", id));
  dismissals.forgetResolved([]);
  assert.equal(dismissals.isDismissed("max", id), false);
});

async function setup(t: TestContext) {
  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const notifier = new Notifier();
  const plugins: Record<string, PluginParts> = {
    matter: { alerts: () => ["Bedroom is unreachable.", { message: "Quiet.", quiet: true }] },
    "nut-ups": { alerts: () => ["The battery needs replacement."] },
  };
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request) => notifier.send(request),
    },
    async (id) => ({ settings: z.object({}), setup: () => plugins[id] }),
  );
  await host.loadAll(plugins);
  const permissions = new PermissionManager(Object.keys(plugins), config.links);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { matter: "read", "nut-ups": "none" },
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
  const getStatus = async (bearer: string) =>
    (await (
      await app.request("/api/status", { headers: { authorization: `Bearer ${bearer}` } })
    ).json()) as HubStatus;
  const dismiss = async (bearer: string, body: unknown) =>
    (
      await app.request("/api/alerts/dismiss", {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}` },
        body: JSON.stringify(body),
      })
    ).status;
  return { signIn, getStatus, dismiss };
}

const messages = ({ alerts }: HubStatus) => alerts.map(({ message }) => message);

test("people dismiss alerts only for themselves", async (t) => {
  const { signIn, getStatus, dismiss } = await setup(t);
  const [ada, max] = [await signIn("ada", "admin"), await signIn("max")];
  const [bedroom] = (await getStatus(ada)).alerts;
  assert.equal(await dismiss(ada, { id: bedroom.id }), 200);

  const after = await getStatus(ada);
  assert.deepEqual(messages(after), ["The battery needs replacement."]);
  assert.deepEqual(
    after.plugins.map(({ id, alertsDismissed }) => [id, alertsDismissed]),
    [
      ["matter", true],
      ["nut-ups", undefined],
    ],
  );
  assert.deepEqual(messages(await getStatus(max)), ["Bedroom is unreachable."]);
  assert.equal(await dismiss(max, { id: bedroom.id }), 200);
  assert.deepEqual(messages(await getStatus(max)), []);
});

test("dismissing needs a person, and an alert that they can see", async (t) => {
  const { signIn, getStatus, dismiss } = await setup(t);
  assert.equal((await getStatus("secret")).alerts[0].id, undefined);
  assert.equal(await dismiss("secret", { id: "x" }), 400);
  assert.equal(await dismiss("nobody", { id: "x" }), 401);
  const max = await signIn("max");
  assert.equal(await dismiss(max, {}), 400);

  const hidden = (await getStatus(await signIn("ada", "admin"))).alerts[1];
  assert.equal(await dismiss(max, { id: hidden.id }), 200);
  // Being allowed to see it later must not start with it hidden.
  const ada = await getStatus(await signIn("max", "admin"));
  assert.ok(messages(ada).includes("The battery needs replacement."));
});

test("forgetResolved retries Postgres deletion after a transient delete failure", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const user = await auth.upsertUserFromOidc({ sub: "u1", name: "Ada", role: "admin" });
  let now = 0;
  const dismissals = new AlertDismissals({ db, now: () => now });
  const alert = { plugin: "matter", message: "Offline." };
  const id = alertId(alert);

  dismissals.dismiss(user.id, id);
  await dismissals.flush();

  // Fail the first delete call, then succeed on retry.
  let failNext = true;
  const origDelete = db.delete.bind(db);
  t.mock.method(db, "delete", ((...args: Parameters<typeof db.delete>) => {
    if (failNext) {
      failNext = false;
      throw new Error("db briefly unavailable");
    }
    return origDelete(...args);
  }) as typeof db.delete);

  now = 20 * MINUTE;
  dismissals.forgetResolved([]);
  await dismissals.flush();

  // On the next tick, even though memory is already clean, the pending prune retries and clears DB.
  dismissals.forgetResolved([]);
  await dismissals.flush();

  const reloaded = new AlertDismissals({ db, now: () => now });
  await reloaded.load();
  assert.equal(reloaded.isDismissed(user.id, id), false);
});
