import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import type {
  ActivityInput,
  MobilePushRequest,
  MqttMessage,
  PluginContext,
  z,
} from "../../server/sdk.js";
import plugin, { settingsSchema } from "./server.js";
import type { SignedCommand } from "./signing.js";
import type { CommandResult, LockStatus } from "./types.js";

const ADMIN = { id: "1", name: "Ada", role: "admin" };
const MEMBER = { id: "2", name: "Max", role: "member" };

type Answer = Omit<CommandResult, "id">;

async function setup({ user = ADMIN as object | null, answer = { ok: true } as Answer } = {}) {
  const handlers = new Map<string, (message: MqttMessage) => void>();
  const sent: SignedCommand[] = [];
  const pushed: MobilePushRequest[] = [];
  const activity: ActivityInput[] = [];
  const receive = (topic: string, payload: string) =>
    handlers.get(topic)?.({ topic, payload: Buffer.from(payload), retained: false });

  const parts = await plugin.setup({
    settings: settingsSchema.parse({ secret: "s".repeat(32) }),
    log: { info() {}, warn() {}, error() {} },
    events: { emit() {} },
    recordActivity: (entry: ActivityInput) => void activity.push(entry),
    pushToEligible: async (request: MobilePushRequest) => void pushed.push(request),
    mqtt: {
      subscribe: (topic: string, handler: (message: MqttMessage) => void) =>
        void handlers.set(topic, handler),
      publish: (_topic: string, payload: unknown) => {
        const command = payload as SignedCommand;
        sent.push(command);
        queueMicrotask(() =>
          receive("gate-lock/result", JSON.stringify({ id: command.id, ...answer })),
        );
      },
    },
  } as unknown as PluginContext<z.output<typeof settingsSchema>>);

  const app = new Hono<{ Variables: { user?: object } }>();
  app.use(async (c, next) => {
    if (user) c.set("user", user);
    await next();
  });
  const routes = new Hono();
  routes.onError((err, c) => c.json({ error: err.message }, "status" in err ? 403 : 502));
  parts.routes?.(routes);
  app.route("/", routes);
  receive("gate-lock/bridge", "online");

  const post = (path: string) => app.request(path, { method: "POST" });
  return { app, parts, post, receive, sent, pushed, activity };
}

test("a member unlocks, and phones are told who it was", async () => {
  const { post, sent, pushed, activity } = await setup({ user: MEMBER });
  assert.equal((await post("/unlock")).status, 200);
  assert.deepEqual(
    sent.map(({ action }) => action),
    ["unlock"],
  );
  assert.equal(pushed[0].title, "Gate unlocked");
  assert.equal(pushed[0].urgent, true);
  assert.equal(activity[0].detail, "Max");
  assert.match(pushed[0].body, /Max/);
});

test("API tokens, which have no user, cannot unlock", async () => {
  const { post, sent, pushed } = await setup({ user: null });
  assert.equal((await post("/unlock")).status, 403);
  assert.equal(sent.length, 0);
  assert.equal(pushed.length, 0);
});

test("phones are told when the lock may have opened, but not when nothing was sent", async () => {
  for (const uncertain of [true, false]) {
    const { post, pushed } = await setup({ answer: { ok: false, error: "no", uncertain } });
    assert.equal((await post("/unlock")).status, 502);
    assert.equal(pushed.length, uncertain ? 1 : 0);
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
  assert.equal(parts.alerts?.().length, 1);
});

test("shows the last valid state and warns about the battery", async () => {
  const { app, receive, parts } = await setup();
  const state = { reachable: true, locked: true, batteryPercent: 20, checkedAt: "2026-12-28" };
  receive("gate-lock/state", JSON.stringify(state));
  receive("gate-lock/state", "nonsense");
  receive("gate-lock/state", JSON.stringify({ ...state, locked: "yes" }));
  const status = (await (await app.request("/status")).json()) as LockStatus;
  assert.deepEqual(status, { ...state, name: "Gate", bridgeOnline: true });
  assert.match(parts.alerts?.()[0] ?? "", /20%/);
});

test("AI agents get no access to the lock", async () => {
  assert.equal((await setup()).parts.tools, undefined);
});

test("settings need a long secret", () => {
  assert.equal(settingsSchema.safeParse({ secret: "short" }).success, false);
});
