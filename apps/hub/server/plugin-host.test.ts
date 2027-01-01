import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { z } from "zod";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { EventBus } from "./events.js";
import { Notifier } from "./notifier.js";
import { definePlugin, type Plugin } from "./plugin.js";
import { PluginHost } from "./plugin-host.js";
import { createMemoryStore } from "./store.js";
import type { HubStatus, NotifyRequest } from "./types.js";

const previousBypassAuth = process.env.DEV_BYPASS_AUTH;

before(() => {
  delete process.env.DEV_BYPASS_AUTH;
});

after(() => {
  if (previousBypassAuth === undefined) delete process.env.DEV_BYPASS_AUTH;
  else process.env.DEV_BYPASS_AUTH = previousBypassAuth;
});

const greeter = definePlugin({
  settings: z.strictObject({ name: z.string() }),
  setup: ({ settings, notify }) => ({
    routes(app) {
      app.get("/hello", (c) => c.json({ hello: settings.name }));
      app.get("/fail", () => {
        throw new Error("device unreachable");
      });
      app.post("/say", async (c) => c.json(await notify({ mode: "speak", message: "hi" })));
    },
    alerts: () => ["Low battery"],
    pill: () => ({ text: "Greeter", tone: "ok" }),
  }),
});

const speaker = definePlugin({
  settings: z.object({}),
  setup: () => ({ speaker: { defaultDevice: "Kitchen", speak: async () => {} } }),
});

const needsMqtt = definePlugin({
  settings: z.object({}),
  setup({ mqtt }) {
    mqtt.subscribe("a", () => {});
    return {};
  },
});

const PLUGINS: Record<string, Plugin> = {
  greeter: greeter as Plugin,
  speaker: speaker as Plugin,
  "needs-mqtt": needsMqtt as Plugin,
};

async function setup(plugins: Record<string, unknown>) {
  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const notifier = new Notifier();
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request: NotifyRequest & { source: string }) => notifier.send(request),
    },
    async (id) => PLUGINS[id],
  );
  await host.loadAll(plugins);
  notifier.speaker = host.plugins.find(({ parts }) => parts.speaker)?.parts.speaker;
  const app = createApp({
    config,
    host,
    notifier,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { authorization: "Bearer secret" } });
  return { app, host, notifier, request };
}

test("serves a plugin's routes, alerts and status under its own path", async () => {
  const { app, request } = await setup({ greeter: { name: "Sam" } });
  assert.equal((await app.request("/api/plugins/greeter/hello")).status, 401);
  assert.deepEqual(await (await request("/api/plugins/greeter/hello")).json(), { hello: "Sam" });
  const status = (await (await request("/api/status")).json()) as HubStatus;
  assert.deepEqual(status.plugins, [{ id: "greeter", pill: { text: "Greeter", tone: "ok" } }]);
  assert.deepEqual(status.alerts, [{ plugin: "greeter", message: "Low battery" }]);
});

test("one broken plugin does not affect the others", async () => {
  const { request } = await setup({ greeter: {}, "needs-mqtt": null, speaker: null });
  const status = (await (await request("/api/status")).json()) as HubStatus;
  const errors = status.plugins.map(({ error }) => error);
  assert.match(errors[0] ?? "", /Invalid settings.*name/s);
  assert.match(errors[1] ?? "", /mqtt section/);
  assert.equal(errors[2], undefined);
  assert.equal((await request("/api/plugins/greeter/hello")).status, 404);
});

test("turns plugin failures into JSON errors", async (t) => {
  const errLog = t.mock.method(console, "error", () => {});
  const { request } = await setup({ greeter: { name: "Sam" } });
  const response = await request("/api/plugins/greeter/fail");
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "internal server error" });
  assert.equal(errLog.mock.callCount(), 1);
});

test("sends a plugin's notifications to the plugin that can speak", async () => {
  const { request, notifier } = await setup({ greeter: { name: "Sam" }, speaker: {} });
  assert.equal((await request("/api/plugins/greeter/say", { method: "POST" })).status, 200);
  const [entry] = notifier.getLog();
  assert.deepEqual([entry.source, entry.device, entry.status], ["greeter", "Kitchen", "sent"]);
});

test("validates messages sent over HTTP", async () => {
  const { request, notifier } = await setup({ speaker: {} });
  const speak = async (body: unknown) =>
    (await request("/speak", { method: "POST", body: JSON.stringify(body) })).status;
  assert.equal(await speak({ message: "hello" }), 200);
  assert.equal(await speak({ message: " " }), 400);
  assert.equal(await speak(null), 400);
  assert.equal(notifier.getLog().length, 1);
});

test("a push from a plugin that is still loading goes out once the hub has started", async () => {
  const pushed: string[] = [];
  const pusher = definePlugin({
    settings: z.object({}),
    async setup({ pushToEligible }) {
      await pushToEligible({ alert: "early", title: "Early", body: "", data: { url: "/" } });
      return {};
    },
  });
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
      pushToEligible: async (plugin, { title }) => void pushed.push(`${plugin}: ${title}`),
    },
    async () => pusher as Plugin,
  );
  await host.loadAll({ pusher: {} });
  assert.deepEqual(pushed, []);
  host.start();
  assert.deepEqual(pushed, ["pusher: Early"]);
  await host.stop();
});

test("loadAll initializes plugins in parallel while preserving declaration order and isolating failures", async () => {
  const events: string[] = [];
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });

  const plugins: Record<string, Plugin> = {
    slow: definePlugin({
      settings: z.object({}),
      async setup() {
        events.push("start:slow");
        await slowGate;
        events.push("done:slow");
        return {};
      },
    }) as Plugin,
    broken: definePlugin({
      settings: z.object({}),
      async setup() {
        events.push("start:broken");
        throw new Error("boom");
      },
    }) as Plugin,
    fast: definePlugin({
      settings: z.object({}),
      async setup() {
        events.push("start:fast");
        releaseSlow();
        events.push("done:fast");
        return {};
      },
    }) as Plugin,
  };

  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
    },
    async (id) => plugins[id],
  );

  await host.loadAll({ slow: {}, broken: {}, fast: {} });

  // fast ran and unblocked slow concurrently, proving parallel initialization.
  assert.ok(events.indexOf("start:fast") < events.indexOf("done:slow"));
  assert.deepEqual(
    host.plugins.map((p) => p.id),
    ["slow", "broken", "fast"],
  );
  assert.equal(host.plugins[0].error, undefined);
  assert.equal(host.plugins[1].error, "boom");
  assert.equal(host.plugins[2].error, undefined);
});

test("stop awaits all async plugin stop hooks and isolates failures", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const stopped: string[] = [];

  const plugins: Record<string, Plugin> = {
    asyncOk: definePlugin({
      settings: z.object({}),
      setup: () => ({
        async stop() {
          await new Promise((resolve) => setTimeout(resolve, 15));
          stopped.push("asyncOk");
        },
      }),
    }) as Plugin,
    asyncFail: definePlugin({
      settings: z.object({}),
      setup: () => ({
        async stop() {
          await new Promise((resolve) => setTimeout(resolve, 5));
          throw new Error("flush failed");
        },
      }),
    }) as Plugin,
    syncOk: definePlugin({
      settings: z.object({}),
      setup: () => ({
        stop() {
          stopped.push("syncOk");
        },
      }),
    }) as Plugin,
  };

  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
    },
    async (id) => plugins[id],
  );
  await host.loadAll({ asyncOk: {}, asyncFail: {}, syncOk: {} });

  await host.stop();
  assert.deepEqual(stopped.sort(), ["asyncOk", "syncOk"]);
  assert.equal(warn.mock.callCount(), 1);
});

test("cleans up event and MQTT subscriptions when plugin setup throws", async (t) => {
  t.mock.method(console, "error", () => {});
  const events = new EventBus();
  let eventFired = 0;
  const unsubscribed: string[] = [];
  const mqtt = {
    subscribe: () => {},
    unsubscribe: (filter: string) => {
      unsubscribed.push(filter);
    },
    publish: () => {},
  };

  const host = new PluginHost(
    {
      events,
      mqtt,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
    },
    async () =>
      definePlugin({
        settings: z.object({}),
        setup({ events: pluginEvents, mqtt: pluginMqtt }) {
          pluginEvents.on("invalidate", () => {
            eventFired += 1;
          });
          pluginMqtt.subscribe("frigate/events", () => {});
          throw new Error("setup failed halfway");
        },
      }) as Plugin,
  );

  await host.loadAll({ halfBroken: {} });
  assert.match(host.plugins[0]?.error ?? "", /setup failed halfway/);
  assert.deepEqual(unsubscribed, ["frigate/events"]);
  events.emit("invalidate", { topic: "status" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(eventFired, 0);
});

test("automatically tags loaded plugin MCP tools with their pluginId", async () => {
  const withTool = definePlugin({
    settings: z.object({}),
    setup: () => ({
      tools: [
        {
          name: "check_thing",
          description: "Check thing",
          access: "read" as const,
          mutatesState: false,
          inputSchema: z.object({}),
          run: async () => "ok",
        },
      ],
    }),
  });
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
    },
    async () => withTool as Plugin,
  );
  await host.loadAll({ "my-plugin": {} });
  assert.equal(host.plugins[0]?.parts.tools?.[0]?.pluginId, "my-plugin");
});
