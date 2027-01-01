import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import type {
  ActivityInput,
  MobilePushRequest,
  MqttMessage,
  PluginContext,
  Store,
  z,
} from "../../server/sdk.js";
import { createMemoryStore, HttpError } from "../../server/sdk.js";
import type { CommandHistory } from "./gate-lock.js";
import plugin, { settingsSchema } from "./server.js";
import { type SignedCommand, signResult, signState } from "./signing.js";
import type { CommandResult, LockState, LockStatus } from "./types.js";

const SECRET = "s".repeat(32);
const ADMIN = { id: "1", name: "Ada", role: "admin" };
const MEMBER = { id: "2", name: "Max", role: "member" };

type Answer = Omit<CommandResult, "id">;

interface SetupOptions {
  user?: object | null;
  /** Null leaves commands unanswered. */
  answer?: Answer | null;
  store?: Store<CommandHistory>;
}

async function setup({
  user = ADMIN,
  answer = { ok: true },
  store = createMemoryStore(),
}: SetupOptions = {}) {
  const handlers = new Map<string, (message: MqttMessage) => void>();
  const sent: SignedCommand[] = [];
  const pushed: MobilePushRequest[] = [];
  const activity: ActivityInput[] = [];
  const warnings: string[] = [];
  const receive = (topic: string, payload: string, retained = false) =>
    handlers.get(topic)?.({ topic, payload: Buffer.from(payload), retained });
  const reply = (result: CommandResult) =>
    receive("gate-lock/result", JSON.stringify({ ...result, sig: signResult(SECRET, result) }));

  const parts = await plugin.setup({
    settings: settingsSchema.parse({ secret: SECRET }),
    log: { info() {}, warn: (message: string) => void warnings.push(message), error() {} },
    events: { emit() {} },
    store: () => store,
    recordActivity: (entry: ActivityInput) => void activity.push(entry),
    pushToEligible: async (request: MobilePushRequest) => void pushed.push(request),
    mqtt: {
      subscribe: (topic: string, handler: (message: MqttMessage) => void) =>
        void handlers.set(topic, handler),
      publish: (_topic: string, payload: unknown) => {
        const command = payload as SignedCommand;
        sent.push(command);
        if (!answer) return;
        queueMicrotask(() => reply({ id: command.id, ...answer }));
      },
    },
  } as unknown as PluginContext<z.output<typeof settingsSchema>>);

  const app = new Hono<{ Variables: { user?: object } }>();
  app.use(async (c, next) => {
    if (user) c.set("user", user);
    await next();
  });
  const routes = new Hono();
  routes.onError((err, c) =>
    c.json({ error: err.message }, err instanceof HttpError ? err.status : 500),
  );
  parts.routes?.(routes);
  app.route("/", routes);
  receive("gate-lock/bridge", "online");

  const post = (path: string) => app.request(path, { method: "POST" });
  const getStatus = async () => (await (await app.request("/status")).json()) as LockStatus;
  const read = (changes: Partial<LockState>, retained = false) => {
    const state = {
      reachable: true,
      locked: true,
      batteryPercent: 90,
      checkedAt: new Date().toISOString(),
      ...changes,
    };
    receive(
      "gate-lock/state",
      JSON.stringify({ ...state, sig: signState(SECRET, state) }),
      retained,
    );
  };
  return { parts, post, receive, reply, read, getStatus, sent, pushed, activity, warnings };
}

test("a member unlocks, and the history says who it was, but no phone does", async () => {
  const { post, sent, pushed, activity } = await setup({ user: MEMBER });
  assert.equal((await post("/unlock")).status, 200);
  assert.deepEqual(
    sent.map(({ action }) => action),
    ["unlock"],
  );
  assert.match(activity[0].title, /unlocked by Max$/);
  assert.equal(pushed.length, 0);
});

test("API tokens, which have no user, cannot unlock", async () => {
  const { post, sent, activity } = await setup({ user: null });
  assert.equal((await post("/unlock")).status, 403);
  assert.equal(sent.length, 0);
  assert.equal(activity.length, 0);
});

test("the history says when the lock may have opened, but not when nothing was sent", async () => {
  for (const uncertain of [true, false]) {
    const { post, pushed, activity } = await setup({
      answer: { ok: false, error: "no", uncertain },
    });
    assert.equal((await post("/unlock")).status, 502);
    assert.deepEqual(
      activity.map(({ title }) => title),
      uncertain ? ["Gate may be unlocked"] : [],
    );
    assert.equal(pushed.length, 0);
  }
});

test("a member can lock", async () => {
  const { post, sent } = await setup({ user: MEMBER });
  assert.equal((await post("/lock")).status, 200);
  assert.equal(sent[0].action, "lock");
});

test("nothing is sent while the bridge is offline", async () => {
  const { post, receive, sent, parts } = await setup();
  assert.deepEqual(parts.alerts?.(), []);
  receive("gate-lock/bridge", "offline");
  assert.equal((await post("/lock")).status, 502);
  assert.equal(sent.length, 0);
  assert.deepEqual(parts.alerts?.(), [
    { message: "Gate: the Bluetooth bridge is offline.", quiet: true },
  ]);
});

test("shows the last valid state and quietly notes a low battery", async () => {
  const { read, receive, parts, getStatus } = await setup();
  const state = { reachable: true, locked: true, batteryPercent: 20, checkedAt: "2026-12-28" };
  read(state);
  receive("gate-lock/state", "nonsense");
  receive("gate-lock/state", JSON.stringify({ ...state, locked: "yes" }));
  assert.deepEqual(await getStatus(), {
    ...state,
    name: "Gate",
    bridgeOnline: true,
    running: null,
    unconfirmed: null,
    lastUnlock: null,
  });
  assert.deepEqual(parts.alerts?.(), [{ message: "Gate: the battery is low (20%).", quiet: true }]);
});

test("AI agents get no access to the lock", async () => {
  assert.equal((await setup()).parts.tools, undefined);
});

test("settings need a long secret", () => {
  assert.equal(settingsSchema.safeParse({ secret: "short" }).success, false);
});

test("a reading from before an unconfirmed command is no longer believed", async () => {
  const store = createMemoryStore<CommandHistory>();
  const failing = { ok: false, error: "no", uncertain: true };
  const { post, read, getStatus } = await setup({ user: MEMBER, answer: failing, store });
  const before = new Date(Date.now() - 1_000).toISOString();
  read({ checkedAt: before });
  assert.equal((await getStatus()).locked, true);

  await post("/unlock");
  // The bridge reports its last reading again along with every answer.
  read({ checkedAt: before });
  const status = await getStatus();
  assert.equal(status.locked, null);
  assert.equal(status.unconfirmed?.action, "unlock");
  assert.equal(status.unconfirmed?.by, "Max");

  const restarted = await setup({ store });
  restarted.read({ checkedAt: before });
  assert.equal((await restarted.getStatus()).locked, null);
  restarted.read({ locked: null, checkedAt: new Date(Date.now() + 1_000).toISOString() });
  assert.ok((await restarted.getStatus()).unconfirmed);
  restarted.read({ locked: false, checkedAt: new Date(Date.now() + 1_000).toISOString() });
  const settled = await restarted.getStatus();
  assert.deepEqual([settled.locked, settled.unconfirmed], [false, null]);
});

test("a failure that sent nothing leaves the last reading alone", async () => {
  const { post, read, getStatus } = await setup({ answer: { ok: false, error: "far away" } });
  read({});
  await post("/unlock");
  const { locked, unconfirmed, running } = await getStatus();
  assert.deepEqual([locked, unconfirmed, running], [true, null, null]);
});

test("remembers who unlocked it last", async () => {
  const { post, getStatus, activity } = await setup({ user: MEMBER });
  assert.equal((await getStatus()).lastUnlock, null);
  await post("/unlock");
  await post("/lock");
  const { lastUnlock } = await getStatus();
  assert.deepEqual([lastUnlock?.action, lastUnlock?.by], ["unlock", "Max"]);
  assert.match(activity[1].title, / by Max$/);
});

test("everyone sees that a command is running", async () => {
  const { post, reply, sent, getStatus } = await setup({ answer: null });
  const unlocking = post("/unlock");
  while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await getStatus()).running, "unlock");
  reply({ id: sent[0].id, ok: true });
  await unlocking;
  assert.equal((await getStatus()).running, null);
});

test("a restart in the middle of an unlock does not make the hub forget it", async () => {
  const store = createMemoryStore<CommandHistory>();
  const { post, sent, reply } = await setup({ user: MEMBER, answer: null, store });
  const unlocking = post("/unlock");
  while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve));

  const restarted = await setup({ store: createMemoryStore(structuredClone(store.read())) });
  assert.equal(restarted.sent.length, 0);
  assert.match(restarted.activity[0].title, /may be unlocked/);
  assert.equal(restarted.pushed.length, 0);
  // The lock may still act on the command for a while after this reading.
  restarted.read({ locked: true, checkedAt: new Date(Date.now() + 5_000).toISOString() });
  const { locked, unconfirmed } = await restarted.getStatus();
  assert.deepEqual([locked, unconfirmed?.action, unconfirmed?.by], [null, "unlock", "Max"]);
  restarted.read({ locked: true, checkedAt: new Date(Date.now() + 60_000).toISOString() });
  assert.equal((await restarted.getStatus()).locked, true);

  reply({ id: sent[0].id, ok: true });
  await unlocking;
  assert.deepEqual((await setup({ store })).activity, []);
});

test("a state that the bridge did not sign is ignored", async () => {
  const { read, receive, getStatus, warnings } = await setup();
  read({ locked: false });
  const forged = {
    reachable: true,
    locked: true,
    batteryPercent: 90,
    checkedAt: new Date(Date.now() + 1_000).toISOString(),
  };
  const sig = signState(SECRET, { ...forged, locked: false });
  for (const message of [
    forged,
    { ...forged, sig },
    { ...forged, sig: "" },
    { ...forged, sig: null },
    { ...forged, sig: signState("x".repeat(32), forged) },
  ]) {
    receive("gate-lock/state", JSON.stringify(message));
  }
  assert.equal((await getStatus()).locked, false);
  assert.equal(warnings.length, 5);
});

test("a signed state kept by the broker is accepted however old it is", async () => {
  const { read, getStatus } = await setup();
  const checkedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  read({ checkedAt }, true);
  const status = await getStatus();
  assert.deepEqual([status.locked, status.checkedAt], [true, checkedAt]);
});

test("an earlier reading that is sent again does not hide a newer one", async () => {
  const { read, getStatus } = await setup();
  const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1_000).toISOString();
  read({ locked: false, checkedAt: at(5) });
  read({ locked: true, checkedAt: at(60) });
  assert.equal((await getStatus()).locked, false);
  // A restarted bridge has not read the lock yet, which does not make old readings new.
  read({ reachable: null, locked: null, batteryPercent: null, checkedAt: null });
  read({ locked: true, checkedAt: at(60) });
  assert.equal((await getStatus()).locked, null);
});

test("readings count again after the bridge's clock was ahead", async () => {
  const { read, getStatus } = await setup();
  read({ locked: true, checkedAt: new Date(Date.now() + 3_600_000).toISOString() });
  read({ locked: false, checkedAt: new Date(Date.now() + 1_000).toISOString() });
  assert.equal((await getStatus()).locked, false);
});

test("only the bridge's own answer to a command counts", async () => {
  const { post, receive, reply, sent, getStatus, warnings } = await setup({ answer: null });
  const locking = post("/lock");
  while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const { id } = sent[0];
  receive("gate-lock/result", JSON.stringify({ id, ok: true }));
  const sig = signResult(SECRET, { id: "another", ok: true });
  receive("gate-lock/result", JSON.stringify({ id, ok: true, sig }));
  assert.equal(warnings.length, 2);
  assert.equal((await getStatus()).running, "lock");
  reply({ id, ok: false, error: "no" });
  assert.equal((await locking).status, 502);
});
