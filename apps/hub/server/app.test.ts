import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { ActivityLog } from "./activity.js";
import { collectInlineScriptHashes, createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { type AuthStore, PostgresAuthStore } from "./db/auth-store.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus, type EventListener, type HubEvents } from "./events.js";
import { upstream } from "./http.js";
import { defineTool } from "./mcp/rpc.js";
import { Notifier } from "./notifier.js";
import type { OidcClient } from "./oidc.js";
import { PermissionManager } from "./permissions.js";
import type { PluginParts } from "./plugin.js";
import { PluginHost } from "./plugin-host.js";
import type { RateLimitConfig } from "./rate-limit.js";
import { createMemoryStore } from "./store.js";
import type { HubStatus, NotificationLogEntry, NotifyRequest } from "./types.js";

const previousBypassAuth = process.env.DEV_BYPASS_AUTH;

before(() => {
  delete process.env.DEV_BYPASS_AUTH;
});

after(() => {
  if (previousBypassAuth === undefined) delete process.env.DEV_BYPASS_AUTH;
  else process.env.DEV_BYPASS_AUTH = previousBypassAuth;
});

interface SetupOptions {
  plugins?: Record<string, PluginParts | Error>;
  speaker?: boolean;
  mqttConnected?: boolean | null;
  isShuttingDown?: () => boolean;
  systemAlerts?: () => Array<{ plugin: string; message: string }>;
  webDir?: string;
  authYaml?: string;
  events?: EventBus;
  activity?: ActivityLog;
  authStore?: AuthStore;
  oidcClient?: OidcClient;
  permissions?: PermissionManager;
  mcpRateLimit?: RateLimitConfig;
  notifyRateLimit?: RateLimitConfig;
}

async function setup({
  plugins = {},
  speaker = true,
  mqttConnected = null,
  isShuttingDown,
  systemAlerts,
  webDir = "/nonexistent",
  authYaml = "apiToken: secret",
  events = new EventBus(),
  activity,
  authStore,
  oidcClient,
  permissions,
  mcpRateLimit,
  notifyRateLimit,
}: SetupOptions = {}) {
  const { hub: config } = parseConfig(`
${authYaml}
${authYaml.includes("database:") ? "" : "database: { url: postgres://unused }"}
title: Test Hub
links:
  - label: Docs
    url: https://example.com/docs
`);
  const notifier = new Notifier();
  if (speaker) notifier.speaker = { defaultDevice: "Kitchen", speak: async () => {} };
  const host = new PluginHost(
    {
      events,
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request: NotifyRequest & { source: string }) => notifier.send(request),
    },
    async (id) => ({
      settings: z.object({}),
      setup() {
        const parts = plugins[id];
        if (parts instanceof Error) throw parts;
        return parts;
      },
    }),
  );
  await host.loadAll(Object.fromEntries(Object.keys(plugins).map((id) => [id, {}])));
  const app = createApp({
    config,
    host,
    notifier,
    activity,
    events,
    authStore,
    oidcClient,
    permissions,
    mcpRateLimit,
    notifyRateLimit,
    isMqttConnected: () => mqttConnected,
    isShuttingDown,
    systemAlerts,
    webDir,
  });
  const request = (url: string, init: RequestInit = {}) =>
    app.request(url, { ...init, headers: { authorization: "Bearer secret" } });
  const post = (url: string, body: unknown) =>
    request(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  const notifications = async () => {
    const response = await request("/api/notifications");
    return ((await response.json()) as { notifications: NotificationLogEntry[] }).notifications;
  };
  return { app, notifier, request, post, notifications };
}

const lamp: PluginParts = {
  routes(app) {
    app.get("/state", (c) => c.json({ on: true }));
  },
  tools: [
    defineTool({
      name: "toggle_lamp",
      description: "Toggle the lamp.",
      access: "control",
      inputSchema: z.object({ room: z.string() }),
      run: async ({ room }) => `Toggled ${room}.`,
    }),
  ],
};

const rpc = (method: string, params?: Record<string, unknown>, id: number = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

test("answers the health check without authentication", async () => {
  let draining = false;
  const { app } = await setup({ isShuttingDown: () => draining });
  const ok = await app.request("/healthz");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { status: "ok" });

  draining = true;
  const shuttingDown = await app.request("/healthz");
  assert.equal(shuttingDown.status, 503);
  assert.deepEqual(await shuttingDown.json(), { status: "shutting_down" });
});

test("rejects requests without a valid token", async () => {
  const { app, notifier } = await setup({ plugins: { lamp } });
  const routes = [
    ["GET", "/api/status"],
    ["GET", "/api/notifications"],
    ["POST", "/speak"],
    ["POST", "/announce"],
    ["GET", "/mcp"],
    ["POST", "/mcp"],
    ["GET", "/api/plugins/lamp/state"],
    ["GET", "/api/nope"],
  ];
  const credentials: Record<string, string>[] = [
    {},
    { authorization: "Bearer wrong!" },
    { authorization: "Bearer secret-but-longer" },
    { authorization: "Basic secret" },
  ];
  for (const [method, url] of routes) {
    for (const headers of credentials) {
      const response = await app.request(url, { method, headers });
      assert.equal(response.status, 401, `${method} ${url}`);
      assert.deepEqual(await response.json(), { error: "unauthorized" });
    }
  }
  assert.deepEqual(notifier.getLog(), []);
});

test("lets requests with the right token through", async () => {
  const { request } = await setup({ plugins: { lamp } });
  assert.equal((await request("/api/status")).status, 200);
  assert.deepEqual(await (await request("/api/plugins/lamp/state")).json(), { on: true });
});

test("reports the signed-in user's email in the status", async (t) => {
  const { NODE_ENV, DEV_BYPASS_AUTH } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ NODE_ENV, DEV_BYPASS_AUTH })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.NODE_ENV = "test";
  process.env.DEV_BYPASS_AUTH = "true";

  const { app } = await setup();
  const response = await app.request("/api/status");
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as HubStatus).userEmail, "dev@localhost");
});

test("reports the hub's status", async () => {
  const { request } = await setup({
    systemAlerts: () => [{ plugin: "system", message: "TLS certificate expires soon." }],
    plugins: {
      sensor: {
        alerts: () => ["Low battery", { message: "Only noted", quiet: true }],
        pill: () => ({ text: "1 low", tone: "warn" }),
      },
      broken: new Error("no such device"),
      lamp,
    },
  });
  const status = (await (await request("/api/status")).json()) as HubStatus;
  assert.equal(status.title, "Test Hub");
  assert.deepEqual(status.links, [{ label: "Docs", url: "https://example.com/docs" }]);
  assert.ok(Number.isInteger(status.uptimeSeconds) && status.uptimeSeconds >= 0);
  assert.equal(status.userEmail, undefined);
  assert.deepEqual(status.quietHours, { range: "", active: false });
  assert.deepEqual(status.plugins, [
    { id: "sensor", pill: { text: "1 low", tone: "warn" } },
    { id: "broken", error: "no such device" },
    { id: "lamp" },
  ]);
  assert.deepEqual(status.alerts, [
    { plugin: "system", message: "TLS certificate expires soon." },
    { plugin: "sensor", message: "Low battery" },
    { plugin: "broken", message: "The broken plugin could not start." },
  ]);
});

test("reports the MQTT connection state", async () => {
  for (const mqttConnected of [true, false, null]) {
    const { request } = await setup({ mqttConnected });
    const status = (await (await request("/api/status")).json()) as HubStatus;
    assert.equal(status.mqttConnected, mqttConnected);
  }
});

test("sends speak and announce requests and logs them", async () => {
  const { post, notifications } = await setup();
  assert.deepEqual(await notifications(), []);

  const spoken = await post("/speak", { message: "  Dinner is ready  " });
  assert.equal(spoken.status, 200);
  assert.deepEqual(await spoken.json(), { status: "sent" });
  const announced = await post("/announce", { message: "Door", urgent: true, device: "Office" });
  assert.equal(announced.status, 200);
  assert.deepEqual(await announced.json(), { status: "sent" });

  assert.deepEqual(
    (await notifications()).map(({ id: _id, timestamp: _timestamp, ...entry }) => entry),
    [
      {
        mode: "announce",
        message: "Door",
        urgent: true,
        device: "Office",
        source: "http",
        status: "sent",
      },
      {
        mode: "speak",
        message: "Dinner is ready",
        urgent: false,
        device: "Kitchen",
        source: "http",
        status: "sent",
      },
    ],
  );
});

test("rejects invalid speak and announce payloads", async () => {
  const { post, notifications } = await setup();
  const payloads = [
    { message: "" },
    { message: "   " },
    {},
    "not json",
    null,
    { message: 42 },
    { message: "hi", urgent: "yes" },
    { message: "hi", device: 1 },
  ];
  for (const url of ["/speak", "/announce"]) {
    for (const payload of payloads) {
      const response = await post(url, payload);
      assert.equal(response.status, 400, `${url} ${JSON.stringify(payload)}`);
      assert.equal(typeof ((await response.json()) as { error: unknown }).error, "string");
    }
  }
  assert.deepEqual(await notifications(), []);
});

test("fails speak and announce when nothing can speak", async () => {
  const { post } = await setup({ speaker: false });
  for (const url of ["/speak", "/announce"]) {
    const response = await post(url, { message: "hi" });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "No enabled plugin can speak" });
  }
});

test("accepts only JSON posts on the MCP endpoint", async () => {
  const { request, post } = await setup();
  const get = await request("/mcp");
  assert.equal(get.status, 405);
  assert.deepEqual(await get.json(), { error: "use POST" });
  const invalid = await post("/mcp", "not json");
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "body must be JSON" });
});

test("lists speech tools only when something can speak", async () => {
  for (const [speaker, expected] of [
    [true, ["speak", "announce", "toggle_lamp"]],
    [false, ["toggle_lamp"]],
  ] as const) {
    const { post } = await setup({ speaker, plugins: { lamp } });
    const response = await post("/mcp", rpc("tools/list"));
    assert.equal(response.status, 200);
    const { result } = (await response.json()) as { result: { tools: { name: string }[] } };
    assert.deepEqual(
      result.tools.map(({ name }) => name),
      expected,
    );
  }
});

test("calls speech and plugin tools over MCP", async () => {
  const { post, notifications } = await setup({ plugins: { lamp } });
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await post("/mcp", rpc("tools/call", { name, arguments: args }));
    assert.equal(response.status, 200);
    return response.json();
  };
  const text = (value: string) => ({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: value }] },
  });

  assert.deepEqual(await call("speak", { message: "Build done" }), text("Sent."));
  assert.deepEqual(await call("announce", { message: "Door" }), text("Sent."));
  assert.deepEqual(await call("toggle_lamp", { room: "office" }), text("Toggled office."));
  assert.deepEqual(
    (await notifications()).map(({ mode, message, source }) => [mode, message, source]),
    [
      ["announce", "Door", "mcp"],
      ["speak", "Build done", "mcp"],
    ],
  );
});

test("acknowledges MCP notifications with an empty response", async () => {
  const { post } = await setup();
  const notification = { jsonrpc: "2.0", method: "notifications/initialized" };
  for (const payload of [notification, [notification, notification]]) {
    const response = await post("/mcp", payload);
    assert.equal(response.status, 202);
    assert.equal(await response.text(), "");
  }
});

test("answers each request in an MCP batch", async () => {
  const { post } = await setup();
  const response = await post("/mcp", [
    rpc("ping", undefined, 1),
    { jsonrpc: "2.0", method: "notifications/initialized" },
    rpc("ping", undefined, 2),
  ]);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [
    { jsonrpc: "2.0", id: 1, result: {} },
    { jsonrpc: "2.0", id: 2, result: {} },
  ]);
});

test("keeps a failing plugin route from affecting other routes", async (t) => {
  const errLog = t.mock.method(console, "error", () => {});
  const { request } = await setup({
    plugins: {
      flaky: {
        routes(app) {
          app.get("/fail", () => {
            throw new Error("device unreachable");
          });
          app.get("/upstream-fail", async (c) =>
            c.json(
              await upstream(() => {
                throw new Error("BLE bridge is offline");
              }),
            ),
          );
          app.get("/status/:code", (c) => {
            const status = Number(c.req.param("code")) as 400 | 404 | 422 | 502;
            throw new HTTPException(status, { message: `failed with ${status}` });
          });
          app.get("/ok", (c) => c.json({ ok: true }));
        },
      },
      lamp,
    },
  });

  const failed = await request("/api/plugins/flaky/fail");
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "internal server error" });
  assert.equal(errLog.mock.callCount(), 1);

  const upstreamFailed = await request("/api/plugins/flaky/upstream-fail");
  assert.equal(upstreamFailed.status, 502);
  assert.deepEqual(await upstreamFailed.json(), { error: "BLE bridge is offline" });
  for (const status of [400, 404, 422, 502]) {
    const response = await request(`/api/plugins/flaky/status/${status}`);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: `failed with ${status}` });
  }
  assert.equal((await request("/api/plugins/flaky/ok")).status, 200);
  assert.equal((await request("/api/plugins/lamp/state")).status, 200);
  assert.equal((await request("/api/status")).status, 200);
});

test("returns a JSON 404 for unknown API routes", async () => {
  const { request } = await setup({ plugins: { lamp } });
  for (const url of ["/api/nope", "/api/plugins/lamp/nope", "/api/plugins/nope/state"]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    assert.deepEqual(await response.json(), { error: "not found" });
  }
});

test("serves the web app for unknown paths", async (t) => {
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-web-"));
  t.after(() => fs.rmSync(webDir, { recursive: true, force: true }));
  const html = "<!doctype html><title>Hub</title>";
  fs.writeFileSync(path.join(webDir, "index.html"), html);
  fs.writeFileSync(path.join(webDir, "app.js"), "export {};");
  const { app, request } = await setup({ webDir });

  const page = await request("/some/spa/route");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  assert.equal(await page.text(), html);

  // index.html is cached at startup, not re-read on every request.
  fs.rmSync(path.join(webDir, "index.html"));
  assert.equal(await (await request("/another/spa/route")).text(), html);

  assert.equal(await (await request("/app.js")).text(), "export {};");
  assert.equal((await request("/_expo/static/js/web/old.js")).status, 404);
  assert.equal((await request("/api/nope")).status, 404);
  assert.equal((await app.request("/some/spa/route")).status, 401);
});

test("enforces token scopes across notify, mcp, read, and admin routes", async (t) => {
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-scopes-"));
  t.after(() => fs.rmSync(webDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>Hub</title>");

  const controllable: PluginParts = {
    routes(app) {
      app.get("/state", (c) => c.json({ on: true }));
      app.post("/toggle", (c) => c.json({ on: false }));
    },
  };

  const { app } = await setup({
    webDir,
    plugins: { lamp: controllable },
    authYaml: `
tokens:
  notifyOnly:
    token: tok-notify
    scopes: [notify]
  mcpOnly:
    token: tok-mcp
    scopes: [mcp]
  readOnly:
    token: tok-read
    scopes: [read]
  adminUser:
    token: tok-admin
    scopes: [admin]
`,
  });

  const send = (token: string, method: string, url: string, body?: unknown) =>
    app.request(url, {
      method,
      headers: { authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  // notify-only: allowed on /speak and /announce, forbidden everywhere else
  assert.equal((await send("tok-notify", "POST", "/speak", { message: "hi" })).status, 200);
  assert.equal((await send("tok-notify", "POST", "/announce", { message: "hi" })).status, 200);
  for (const [method, url, body] of [
    ["POST", "/mcp", rpc("ping")],
    ["GET", "/api/status"],
    ["GET", "/api/notifications"],
    ["GET", "/api/plugins/lamp/state"],
    ["POST", "/api/plugins/lamp/toggle"],
    ["GET", "/some/spa/route"],
  ] as const) {
    const res = await send("tok-notify", method, url, body);
    assert.equal(res.status, 403, `notify ${method} ${url}`);
    assert.deepEqual(await res.json(), { error: "forbidden" });
  }

  // mcp-only: allowed on /mcp, forbidden on notify/api/spa
  assert.equal((await send("tok-mcp", "POST", "/mcp", rpc("ping"))).status, 200);
  assert.equal((await send("tok-mcp", "POST", "/speak", { message: "hi" })).status, 403);
  assert.equal((await send("tok-mcp", "GET", "/api/status")).status, 403);
  assert.equal((await send("tok-mcp", "POST", "/api/plugins/lamp/toggle")).status, 403);

  // read-only: allowed on GET /api/* and SPA, forbidden on mutations, notify, and /mcp
  assert.equal((await send("tok-read", "GET", "/api/status")).status, 200);
  assert.equal((await send("tok-read", "GET", "/api/notifications")).status, 200);
  assert.equal((await send("tok-read", "GET", "/api/plugins/lamp/state")).status, 200);
  assert.equal((await send("tok-read", "GET", "/some/spa/route")).status, 200);
  assert.equal((await send("tok-read", "POST", "/api/plugins/lamp/toggle")).status, 403);
  assert.equal((await send("tok-read", "POST", "/speak", { message: "hi" })).status, 403);
  assert.equal((await send("tok-read", "POST", "/mcp", rpc("ping"))).status, 403);

  // admin: full access
  assert.equal((await send("tok-admin", "POST", "/speak", { message: "hi" })).status, 200);
  assert.equal((await send("tok-admin", "POST", "/mcp", rpc("ping"))).status, 200);
  assert.equal((await send("tok-admin", "GET", "/api/status")).status, 200);
  assert.equal((await send("tok-admin", "POST", "/api/plugins/lamp/toggle")).status, 200);
  assert.equal((await send("tok-admin", "GET", "/some/spa/route")).status, 200);
});

/** Counts who is listening for each event, to catch streams that never let go. */
class CountingEventBus extends EventBus {
  readonly counts = new Map<string, number>();

  override on<Name extends keyof HubEvents>(name: Name, listener: EventListener<Name>): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    super.on(name, listener);
  }

  override off<Name extends keyof HubEvents>(name: Name, listener: EventListener<Name>): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) - 1);
    super.off(name, listener);
  }
}

test("streams invalidation events to readers only, and lets go when they leave", async () => {
  const events = new CountingEventBus();
  const { app } = await setup({
    events,
    authYaml: `
tokens:
  notifyOnly:
    token: tok-notify
    scopes: [notify]
  readOnly:
    token: tok-read
    scopes: [read]
  adminUser:
    token: tok-admin
    scopes: [admin]
`,
  });
  const open = (token?: string) =>
    app.request("/api/events", {
      headers: token ? { authorization: `Bearer ${token}` } : undefined,
    });

  assert.equal((await open()).status, 401);
  assert.equal((await open("tok-notify")).status, 403);
  assert.equal(events.counts.get("invalidate"), undefined);

  for (const token of ["tok-read", "tok-admin"]) {
    const response = await open(token);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.ok(response.body);
    const reader = response.body.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);

    assert.equal(await read(), ": connected\n\n");
    assert.equal(events.counts.get("invalidate"), 1);
    events.emit("invalidate", { topic: "matter" });
    assert.equal(await read(), 'event: invalidate\ndata: {"topic":"matter"}\n\n');

    await reader.cancel();
    assert.equal(events.counts.get("invalidate"), 0);
    assert.equal(events.counts.get("shutdown"), 0);
  }
});

test("ends event streams when the hub shuts down", async () => {
  const events = new EventBus();
  const { request } = await setup({ events });
  const response = await request("/api/events");
  assert.ok(response.body);
  const reader = response.body.getReader();
  await reader.read();

  events.emit("shutdown", {});
  assert.equal((await reader.read()).done, true);
});

test("serves filtered recent activity over HTTP and MCP", async () => {
  const activity = new ActivityLog();
  activity.record("homekit-thermostat", {
    category: "home",
    title: "HVAC started cooling",
    tone: "ok",
  });
  activity.record("frigate", {
    category: "security",
    title: "Person on front",
    tone: "warn",
  });

  const { request, post } = await setup({ activity });
  const all = (await (await request("/api/activity")).json()) as {
    events: Array<{ title: string; category: string }>;
  };
  assert.equal(all.events.length, 2);
  assert.equal(all.events[0].title, "Person on front");

  const homeOnly = (await (await request("/api/activity?category=home")).json()) as {
    events: Array<{ title: string }>;
  };
  assert.deepEqual(
    homeOnly.events.map((e) => e.title),
    ["HVAC started cooling"],
  );

  const mcpRes = await post("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "get_recent_activity", arguments: { category: "security" } },
  });
  assert.equal(mcpRes.status, 200);
  const mcpBody = (await mcpRes.json()) as { result: { content: Array<{ text: string }> } };
  const parsed = JSON.parse(mcpBody.result.content[0].text) as {
    events: Array<{ title: string }>;
  };
  assert.deepEqual(
    parsed.events.map((e) => e.title),
    ["Person on front"],
  );
});

test("supports Pocket ID OIDC web login, cookie sessions, CSRF protection, and mobile exchange", async (t) => {
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-oidc-web-"));
  t.after(() => fs.rmSync(webDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>Hub</title>");

  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  let lastAuthParams: { state: string; nonce: string } | undefined;
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl({ state, nonce, redirectUri }) {
      lastAuthParams = { state, nonce };
      return `https://auth.example.com/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;
    },
    async exchangeCode({ code, expectedNonce }) {
      assert.equal(code, "provider-code");
      assert.equal(expectedNonce, lastAuthParams?.nonce);
      return {
        sub: "pocket-user-1",
        email: "family@example.com",
        name: "Family Member",
        role: "member",
        groups: ["family"],
      };
    },
  };

  const controllable: PluginParts = {
    routes(app) {
      app.post("/toggle", (c) => c.json({ ok: true }));
    },
  };

  const permissions = new PermissionManager(["matter"], []);
  permissions.syncOidcGroups([{ name: "family", friendlyName: "Family" }]);
  permissions.setPluginAccess("matter", { roles: { family: "control" } });

  const { app } = await setup({
    webDir,
    plugins: { matter: controllable },
    authStore,
    oidcClient,
    permissions,
    authYaml: `
tokens:
  notify:
    token: tok-notify
    scopes: [notify, mcp]
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`,
  });

  // Unauthenticated SPA shell renders publicly when OIDC is enabled, while /api/status returns 401.
  assert.equal((await app.request("/")).status, 200);
  assert.equal((await app.request("/api/status")).status, 401);
  assert.deepEqual(await (await app.request("/api/auth/me")).json(), {
    authenticated: false,
    oidcEnabled: true,
  });

  // Web login -> callback -> cookie session.
  const loginRes = await app.request("/api/auth/login?returnTo=/%23devices");
  assert.equal(loginRes.status, 302);
  const rawTxCookie = loginRes.headers.get("set-cookie") ?? "";
  assert.match(
    rawTxCookie,
    /^__Host-hub_oidc_tx=[^;]+; Path=\/; .*HttpOnly; SameSite=Lax; Secure$/,
  );
  assert.doesNotMatch(rawTxCookie, /Domain=/i);
  const txCookie = rawTxCookie.split(";")[0];
  assert.ok(lastAuthParams);

  const cbRes = await app.request(
    `/api/auth/callback?code=provider-code&state=${lastAuthParams.state}`,
    {
      headers: {
        cookie: txCookie,
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
      },
    },
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "/#devices");
  const setCookies = cbRes.headers.getSetCookie();
  assert.ok(
    setCookies.some((item) =>
      /^__Host-hub_oidc_tx=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax; Secure$/.test(item),
    ),
  );
  const rawSessionCookie = setCookies.find((item) => item.startsWith("__Host-hub_session="));
  assert.ok(rawSessionCookie);
  assert.match(
    rawSessionCookie,
    /^__Host-hub_session=[^;]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/,
  );
  assert.doesNotMatch(rawSessionCookie, /Domain=/i);
  const sessionCookie = rawSessionCookie.split(";")[0];

  // Authenticated GET + mutation with matching Origin succeed for member role.
  const statusRes = await app.request("/api/status", { headers: { cookie: sessionCookie } });
  assert.equal(statusRes.status, 200);
  const status = (await statusRes.json()) as HubStatus;
  assert.equal(status.user?.name, "Family Member");
  assert.equal(status.user?.role, "member");

  const okToggle = await app.request("/api/plugins/matter/toggle", {
    method: "POST",
    headers: { cookie: sessionCookie, origin: "https://hub.example.com" },
  });
  assert.equal(okToggle.status, 200);

  // Cross-site POST with cookie is rejected by CSRF protection.
  const badCsrf = await app.request("/api/plugins/matter/toggle", {
    method: "POST",
    headers: { cookie: sessionCookie, origin: "https://evil.example.com" },
  });
  assert.equal(badCsrf.status, 403);

  // Sessions list includes current device; logout revokes it immediately.
  const sessionsBody = (await (
    await app.request("/api/auth/sessions", { headers: { cookie: sessionCookie } })
  ).json()) as { sessions: Array<{ id: string; deviceName?: string; current: boolean }> };
  assert.equal(sessionsBody.sessions.length, 1);
  assert.equal(sessionsBody.sessions[0].deviceName, "Safari on iPhone");
  assert.equal(sessionsBody.sessions[0].current, true);

  const logoutRes = await app.request("/api/auth/logout", {
    method: "POST",
    headers: { cookie: sessionCookie, origin: "https://hub.example.com" },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(
    (await app.request("/api/status", { headers: { cookie: sessionCookie } })).status,
    401,
  );

  // Mobile OIDC handoff flow -> /api/auth/exchange -> Bearer session token.
  const mobileLogin = await app.request("/api/auth/login?redirectUri=hub%3A%2F%2Fauth%2Fcallback");
  assert.equal(mobileLogin.status, 302);
  const mobileTxCookie = (mobileLogin.headers.get("set-cookie") ?? "").split(";")[0];
  const mobileCb = await app.request(
    `/api/auth/callback?code=provider-code&state=${lastAuthParams.state}`,
    { headers: { cookie: mobileTxCookie } },
  );
  assert.equal(mobileCb.status, 302);
  const handoffUrl = new URL(mobileCb.headers.get("location") ?? "");
  assert.equal(handoffUrl.protocol, "hub:");
  const handoffCode = handoffUrl.searchParams.get("code");
  assert.ok(handoffCode);

  const exchangeRes = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: handoffCode, deviceName: "Nver's iPhone" }),
  });
  assert.equal(exchangeRes.status, 200);
  const exchanged = (await exchangeRes.json()) as { token: string; user: { name: string } };
  assert.equal(exchanged.user.name, "Family Member");

  // Reusing handoff code fails; using exchanged Bearer session token succeeds.
  assert.equal(
    (
      await app.request("/api/auth/exchange", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: handoffCode }),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await app.request("/api/plugins/matter/toggle", {
        method: "POST",
        headers: { authorization: `Bearer ${exchanged.token}` },
      })
    ).status,
    200,
  );
});

async function setupMobileAuth(t: TestContext, mobileRedirectSchemes?: string) {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  let state = "";
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl(params) {
      state = params.state;
      return `https://auth.example.com/authorize?state=${state}`;
    },
    async exchangeCode({ code }) {
      if (code !== "provider-code") throw new Error("bad code");
      return { sub: "pocket-user-1", name: "Family Member", role: "member", groups: [] };
    },
  };
  const { app } = await setup({
    authStore,
    oidcClient,
    authYaml: `
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
${mobileRedirectSchemes ? `  mobileRedirectSchemes: ${mobileRedirectSchemes}` : ""}
`,
  });
  const login = (redirectUri: string) =>
    app.request(`/api/auth/login?redirectUri=${encodeURIComponent(redirectUri)}`);
  const callback = async (redirectUri: string, query: (state: string) => string) => {
    const cookie = ((await login(redirectUri)).headers.get("set-cookie") ?? "").split(";")[0];
    const response = await app.request(`/api/auth/callback?${query(state)}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 302);
    return response.headers.get("location") ?? "";
  };
  return { app, authStore, login, callback };
}

const EXPO_GO_REDIRECT = "exp://192.168.1.50:8081/--/auth/callback";

test("rejects Expo Go redirects unless the exp scheme is configured", async (t) => {
  const { login } = await setupMobileAuth(t);
  const response = await login(EXPO_GO_REDIRECT);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "unsupported mobile redirectUri" });
  assert.equal((await login("hub://auth/callback")).status, 302);
});

test("hands a code back to Expo Go when the exp scheme is configured", async (t) => {
  const { login, callback } = await setupMobileAuth(t, "[hub, exp]");
  for (const invalid of [
    "https://evil.example.com/callback",
    "hub://AUTH/callback",
    "hub://auth:8080/callback",
    "hub://auth/x/../callback",
    "hub://auth/callback?x=1",
    "hub://evil.com/steal",
    "exp://evil.com/other",
  ]) {
    assert.equal((await login(invalid)).status, 400, invalid);
  }

  const location = await callback(EXPO_GO_REDIRECT, (state) => `code=provider-code&state=${state}`);
  assert.ok(location.startsWith(`${EXPO_GO_REDIRECT}?code=`), location);
});

test("returns failed mobile sign-ins to the app instead of the web page", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { app, authStore, callback } = await setupMobileAuth(t, "[hub, exp]");
  const redirect = "hub://auth/callback";

  assert.equal(
    await callback(redirect, (state) => `error=access_denied&state=${state}`),
    `${redirect}?authError=access_denied`,
  );
  assert.equal(
    await callback(redirect, () => "code=provider-code&state=wrong"),
    `${redirect}?authError=invalid_state`,
  );
  assert.equal(
    await callback(EXPO_GO_REDIRECT, (state) => `code=bad&state=${state}`),
    `${EXPO_GO_REDIRECT}?authError=auth_failed`,
  );

  const user = await authStore.upsertUserFromOidc({
    sub: "pocket-user-1",
    name: "Family Member",
    role: "member",
  });
  await authStore.setUserDisabled(user.id, true);
  assert.equal(
    await callback(redirect, (state) => `code=provider-code&state=${state}`),
    `${redirect}?authError=account_disabled`,
  );

  const withoutTransaction = await app.request("/api/auth/callback?error=access_denied");
  assert.equal(withoutTransaction.headers.get("location"), "/?authError=access_denied");
});

test("sets security headers, enforces body limits, validates queries, and rate-limits auth endpoints", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl({ state }) {
      return `https://auth.example.com/authorize?state=${state}`;
    },
    async exchangeCode() {
      return { sub: "u1", name: "User", role: "member", groups: [] };
    },
  };
  const { hub: config } = parseConfig(`
apiToken: secret
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`);
  const notifier = new Notifier();
  const activity = new ActivityLog({ db });
  const host = new PluginHost({
    events: new EventBus(),
    mqtt: null,
    store: () => createMemoryStore(),
    notify: (req) => notifier.send(req),
  });
  const app = createApp({
    config,
    host,
    notifier,
    activity,
    authStore,
    oidcClient,
    authRateLimit: { max: 2, windowMs: 60_000 },
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });

  // Security headers
  const health = await app.request("/healthz");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.equal(health.headers.get("x-frame-options"), "DENY");
  const csp = health.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /worker-src 'self' blob:/);
  assert.match(csp, /media-src 'self' blob:/);
  assert.match(csp, /script-src 'self'(?:;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);

  // Query validation rejects malformed limit / category.
  const headers = { authorization: "Bearer secret" };
  assert.equal((await app.request("/api/activity?limit=abc", { headers })).status, 400);
  assert.equal((await app.request("/api/activity?category=invalid", { headers })).status, 400);
  assert.equal((await app.request("/api/notifications?limit=0", { headers })).status, 400);

  // Body limit rejects >1 MiB payloads.
  const oversized = JSON.stringify({ message: "a".repeat(1024 * 1024 + 64) });
  const tooLarge = await app.request("/speak", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: oversized,
  });
  assert.equal(tooLarge.status, 413);

  // Rate limiting on /api/auth/login and /api/auth/exchange.
  const ipHeaders = { "x-forwarded-for": "203.0.113.10" };
  assert.equal((await app.request("/api/auth/login", { headers: ipHeaders })).status, 302);
  assert.equal((await app.request("/api/auth/login", { headers: ipHeaders })).status, 302);
  assert.equal((await app.request("/api/auth/login", { headers: ipHeaders })).status, 429);

  for (let i = 0; i < 2; i += 1) {
    const res = await app.request("/api/auth/exchange", {
      method: "POST",
      headers: { ...ipHeaders, "content-type": "application/json" },
      body: JSON.stringify({ code: "bad" }),
    });
    assert.equal(res.status, 401);
  }
  const limitedExchange = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { ...ipHeaders, "content-type": "application/json" },
    body: JSON.stringify({ code: "bad" }),
  });
  assert.equal(limitedExchange.status, 429);
});

test("enforces auth rate-limit client IP extraction according to trustProxy and trustedProxyCidrs", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl({ state }) {
      return `https://auth.example.com/authorize?state=${state}`;
    },
    async exchangeCode() {
      return { sub: "u1", name: "User", role: "member", groups: [] };
    },
  };

  const buildApp = (proxyYaml: string) => {
    const { hub: config } = parseConfig(`
apiToken: secret
${proxyYaml}
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`);
    const notifier = new Notifier();
    const host = new PluginHost({
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (req) => notifier.send(req),
    });
    return createApp({
      config,
      host,
      notifier,
      authStore,
      oidcClient,
      authRateLimit: { max: 1, windowMs: 60_000 },
      isMqttConnected: () => null,
      webDir: "/nonexistent",
    });
  };

  const peerEnv = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });
  const loginFrom = (
    app: ReturnType<typeof createApp>,
    headers: Record<string, string>,
    remoteAddress?: string,
  ) =>
    app.request("/api/auth/login", { headers }, remoteAddress ? peerEnv(remoteAddress) : undefined);

  // 1. Default trustProxy: none ignores CF-Connecting-IP and X-Forwarded-For completely.
  const noneApp = buildApp("");
  assert.equal(
    (
      await loginFrom(
        noneApp,
        { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" },
        "::ffff:192.168.1.50",
      )
    ).status,
    302,
  );
  assert.equal(
    (
      await loginFrom(
        noneApp,
        { "cf-connecting-ip": "3.3.3.3", "x-forwarded-for": "4.4.4.4" },
        "192.168.1.50",
      )
    ).status,
    429,
  );
  assert.equal((await loginFrom(noneApp, {}, "192.168.1.51")).status, 302);

  // 2. trustProxy: forwarded (no trustedProxyCidrs) uses rightmost XFF and ignores CF-Connecting-IP.
  const forwardedApp = buildApp("trustProxy: forwarded");
  assert.equal(
    (
      await loginFrom(forwardedApp, {
        "cf-connecting-ip": "1.1.1.1",
        "x-forwarded-for": "9.9.9.9, 203.0.113.10",
      })
    ).status,
    302,
  );
  // Changing spoofed leftmost XFF and spoofed CF-Connecting-IP hits the same bucket (203.0.113.10).
  assert.equal(
    (
      await loginFrom(forwardedApp, {
        "cf-connecting-ip": "8.8.8.8",
        "x-forwarded-for": "7.7.7.7, 203.0.113.10",
      })
    ).status,
    429,
  );
  // Different rightmost IP gets a fresh bucket.
  assert.equal(
    (await loginFrom(forwardedApp, { "x-forwarded-for": "9.9.9.9, 203.0.113.11" })).status,
    302,
  );

  // 3. trustProxy: forwarded + trustedProxyCidrs (production Traefik + cloudflared + LAN topology).
  const prodApp = buildApp(`
trustProxy: forwarded
trustedProxyCidrs:
  - 10.42.0.0/16
`);
  // Cloudflare attacker forging leftmost XFF; Traefik appends cloudflared pod IP 10.42.0.15.
  assert.equal(
    (
      await loginFrom(
        prodApp,
        { "x-forwarded-for": "9.9.9.9, 198.51.100.7, 10.42.0.15" },
        "::ffff:10.42.0.12",
      )
    ).status,
    302,
  );
  assert.equal(
    (
      await loginFrom(
        prodApp,
        { "x-forwarded-for": "10.42.0.99, 198.51.100.7, 10.42.0.15" },
        "10.42.0.12",
      )
    ).status,
    429,
  );
  // Second Cloudflare user behind same cloudflared pod gets its own bucket (not collapsed to 10.42.0.15).
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "203.0.113.42, 10.42.0.15" }, "10.42.0.12"))
      .status,
    302,
  );
  // LAN client through Traefik cannot spoof CF-Connecting-IP.
  assert.equal(
    (
      await loginFrom(
        prodApp,
        { "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "192.168.1.50" },
        "10.42.0.12",
      )
    ).status,
    302,
  );
  assert.equal(
    (
      await loginFrom(
        prodApp,
        { "cf-connecting-ip": "2.2.2.2", "x-forwarded-for": "192.168.1.50" },
        "10.42.0.12",
      )
    ).status,
    429,
  );
  // Direct untrusted peer (outside 10.42.0.0/16) cannot spoof X-Forwarded-For.
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "1.1.1.1" }, "192.168.1.99")).status,
    302,
  );
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "2.2.2.2" }, "192.168.1.99")).status,
    429,
  );
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "1.1.1.1" }, "192.168.1.100")).status,
    302,
  );
  // Malformed rightmost XFF falls back to peerIp.
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "1.2.3.4, not-an-ip" }, "10.42.0.12")).status,
    302,
  );
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "5.6.7.8, not-an-ip" }, "10.42.0.12")).status,
    429,
  );
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "1.2.3.4, not-an-ip" }, "10.42.0.13")).status,
    302,
  );
  // All-trusted XFF (e.g. in-cluster pod) resolves to leftmost trusted hop rather than collapsing to Traefik.
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "10.42.0.98" }, "10.42.0.12")).status,
    302,
  );
  assert.equal(
    (await loginFrom(prodApp, { "x-forwarded-for": "10.42.0.99" }, "10.42.0.12")).status,
    302,
  );

  // 4. trustProxy: cloudflare uses CF-Connecting-IP, falls back to rightmost XFF, then peerIp.
  const cfApp = buildApp(`
trustProxy: cloudflare
trustedProxyCidrs:
  - 10.42.0.0/16
`);
  assert.equal(
    (
      await loginFrom(
        cfApp,
        { "cf-connecting-ip": "198.51.100.20", "x-forwarded-for": "203.0.113.1" },
        "10.42.0.12",
      )
    ).status,
    302,
  );
  assert.equal(
    (
      await loginFrom(
        cfApp,
        { "cf-connecting-ip": "198.51.100.20", "x-forwarded-for": "203.0.113.2" },
        "10.42.0.12",
      )
    ).status,
    429,
  );
  // Fallback to rightmost non-trusted XFF when CF-Connecting-IP is missing or malformed.
  assert.equal(
    (
      await loginFrom(
        cfApp,
        {
          "cf-connecting-ip": "not-an-ip",
          "x-forwarded-for": "9.9.9.9, 198.51.100.21, 10.42.0.15",
        },
        "10.42.0.12",
      )
    ).status,
    302,
  );
  assert.equal(
    (
      await loginFrom(
        cfApp,
        { "x-forwarded-for": "8.8.8.8, 198.51.100.21, 10.42.0.15" },
        "10.42.0.12",
      )
    ).status,
    429,
  );
  // Untrusted direct peer cannot spoof CF-Connecting-IP either when trustedProxyCidrs is set.
  assert.equal(
    (await loginFrom(cfApp, { "cf-connecting-ip": "1.1.1.1" }, "192.168.1.99")).status,
    302,
  );
  assert.equal(
    (await loginFrom(cfApp, { "cf-connecting-ip": "2.2.2.2" }, "192.168.1.99")).status,
    429,
  );
});

test("pushes non-admin activity visibility into SQL so limit returns authorized events", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const member = await authStore.upsertUserFromOidc({
    sub: "sub-member",
    name: "Family",
    role: "member",
  });
  const memberSess = await authStore.createSession({
    userId: member.id,
    kind: "bearer",
    ttlMs: 3_600_000,
  });

  let tick = Date.parse("2026-12-30T10:00:00Z");
  const activity = new ActivityLog({
    db,
    now: () => {
      tick += 1000;
      return tick;
    },
  });
  // Older allowed events from matter
  activity.record("matter", { category: "home", title: "Allowed 1", tone: "ok" });
  activity.record("matter", { category: "home", title: "Allowed 2", tone: "ok" });
  // Newer restricted events from proxmox-ve and system
  activity.record("proxmox-ve", { category: "system", title: "Restricted 1", tone: "warn" });
  activity.record("proxmox-ve", { category: "home", title: "Restricted 2", tone: "warn" });
  activity.record("system", { category: "system", title: "Restricted 3", tone: "warn" });
  await activity.flush();

  const permissions = new PermissionManager(["matter", "proxmox-ve"], []);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { matter: "read", "proxmox-ve": "none" },
    showActivity: true,
  });

  const { app } = await setup({
    authStore,
    activity,
    permissions,
    plugins: { matter: {}, "proxmox-ve": {} },
  });

  const res = await app.request("/api/activity?limit=2", {
    headers: { authorization: `Bearer ${memberSess.token}` },
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { events: Array<{ title: string }> };
  assert.deepEqual(
    body.events.map((e) => e.title),
    ["Allowed 2", "Allowed 1"],
  );
});

test("separates /healthz liveness from /readyz DB readiness and logs error/slow requests", async (t) => {
  const warnings: string[] = [];
  t.mock.method(console, "warn", (line: string) => warnings.push(String(line)));

  let shuttingDown = false;
  let readyMode: "ok" | "fail" | "hang" = "ok";

  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const notifier = new Notifier();
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (req) => notifier.send(req),
    },
    async () => ({
      settings: z.object({}),
      setup: () => ({
        routes(app) {
          app.get("/slow", async (c) => {
            await new Promise((resolve) => setTimeout(resolve, 25));
            return c.json({ ok: true });
          });
        },
      }),
    }),
  );
  await host.loadAll({ slow: {} });

  const app = createApp({
    config,
    host,
    notifier,
    isMqttConnected: () => null,
    isShuttingDown: () => shuttingDown,
    checkReady: async () => {
      if (readyMode === "ok") return true;
      if (readyMode === "fail") throw new Error("db down");
      return new Promise<boolean>(() => {});
    },
    readyTimeoutMs: 25,
    slowRequestMs: 10,
    webDir: "/nonexistent",
  });

  // Healthy state: both /healthz and /readyz return 200 without auth.
  assert.equal((await app.request("/healthz")).status, 200);
  assert.equal((await app.request("/readyz")).status, 200);

  // Failing DB: /healthz stays 200 (alive), /readyz returns 503.
  readyMode = "fail";
  assert.equal((await app.request("/healthz")).status, 200);
  const failedReady = await app.request("/readyz");
  assert.equal(failedReady.status, 503);
  assert.deepEqual(await failedReady.json(), { status: "not_ready" });

  // Hung DB probe times out promptly and returns 503.
  readyMode = "hang";
  assert.equal((await app.request("/readyz")).status, 503);

  // Probe endpoints must not spam request logs even when returning 503.
  assert.equal(warnings.length, 0);

  // Shutting down: both /healthz and /readyz return 503.
  shuttingDown = true;
  readyMode = "ok";
  assert.equal((await app.request("/healthz")).status, 503);
  const shuttingReady = await app.request("/readyz");
  assert.equal(shuttingReady.status, 503);
  assert.deepEqual(await shuttingReady.json(), { status: "shutting_down" });
  assert.equal(warnings.length, 0);

  // Slow and 4xx requests are logged by request logging middleware.
  const slowRes = await app.request("/api/plugins/slow/slow", {
    headers: { authorization: "Bearer secret" },
  });
  assert.equal(slowRes.status, 200);
  assert.equal(
    (await app.request("/api/missing", { headers: { authorization: "Bearer secret" } })).status,
    404,
  );
  assert.ok(warnings.some((line) => line.includes("/api/plugins/slow/slow -> 200")));
  assert.ok(warnings.some((line) => line.includes("/api/missing -> 404")));

  // Without a DB readiness check configured, /readyz returns 200 when not shutting down.
  const noDbApp = createApp({
    config,
    host,
    notifier,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });
  assert.equal((await noDbApp.request("/readyz")).status, 200);
});

test("enforces role-based plugin/system permissions and admin user management API", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const adminUser = await authStore.upsertUserFromOidc({
    sub: "sub-admin",
    email: "admin@example.com",
    name: "Admin",
    role: "admin",
  });
  const memberUser = await authStore.upsertUserFromOidc({
    sub: "sub-member",
    email: "family@example.com",
    name: "Family",
    role: "member",
  });
  const adminSess = await authStore.createSession({
    userId: adminUser.id,
    kind: "bearer",
    ttlMs: 3_600_000,
  });
  const memberSess = await authStore.createSession({
    userId: memberUser.id,
    kind: "bearer",
    ttlMs: 3_600_000,
  });

  const makePlugin = (alertText?: string): PluginParts => ({
    routes(app) {
      app.get("/state", (c) => c.json({ ok: true }));
      app.post("/action", (c) => c.json({ ok: true }));
    },
    ...(alertText ? { alerts: () => [alertText] } : {}),
  });

  const activity = new ActivityLog();
  activity.record("matter", { category: "home", title: "Blinds opened", tone: "ok" });
  activity.record("proxmox-ve", { category: "system", title: "Node rebooted", tone: "warn" });

  const { app } = await setup({
    authStore,
    activity,
    mqttConnected: true,
    systemAlerts: () => [{ plugin: "system", message: "Cert expiring" }],
    plugins: {
      matter: makePlugin("Blind offline"),
      frigate: makePlugin(),
      "proxmox-ve": makePlugin("Proxmox node down"),
    },
  });

  const asAdmin = (method: string, url: string, body?: unknown) =>
    app.request(url, {
      method,
      headers: {
        authorization: `Bearer ${adminSess.token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const asMember = (method: string, url: string, body?: unknown) =>
    app.request(url, {
      method,
      headers: {
        authorization: `Bearer ${memberSess.token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  // Built-in Default role starts empty: ungrouped member sees no plugins, alerts, or activity until granted.
  const initialStatus = (await (await asMember("GET", "/api/status")).json()) as HubStatus;
  assert.deepEqual(initialStatus.plugins, []);
  assert.deepEqual(initialStatus.alerts, []);
  assert.equal((await asMember("GET", "/api/activity")).status, 403);
  assert.equal((await asMember("POST", "/api/plugins/matter/action")).status, 403);
  assert.equal((await asMember("GET", "/api/plugins/frigate/state")).status, 403);
  assert.equal((await asMember("GET", "/api/admin/overview")).status, 403);

  // Admin grants matter (control), frigate (read), activity, and speech via the admin API.
  const overviewRes = await asAdmin("GET", "/api/admin/overview");
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as {
    permissions: {
      plugins: Record<string, string>;
      showSystemSection: boolean;
      showActivity: boolean;
      allowSpeech: boolean;
      hiddenLinks: string[];
    };
    users: Array<{ id: string; activeSessionCount: number }>;
  };
  assert.equal(overview.users.length, 2);

  const grantRes = await asAdmin("PUT", "/api/admin/permissions", {
    ...overview.permissions,
    plugins: { ...overview.permissions.plugins, matter: "control", frigate: "read" },
    showActivity: true,
    allowSpeech: true,
  });
  assert.equal(grantRes.status, 200);

  const memberStatus = (await (await asMember("GET", "/api/status")).json()) as HubStatus;
  assert.deepEqual(
    memberStatus.plugins.map((p) => p.id),
    ["matter", "frigate"],
  );
  assert.deepEqual(memberStatus.alerts, [
    { id: "matter:Blind offline", plugin: "matter", message: "Blind offline" },
  ]);
  assert.equal(memberStatus.mqttConnected, null);
  assert.equal(memberStatus.capabilities?.admin, false);
  assert.equal(memberStatus.capabilities?.system, false);

  assert.equal((await asMember("POST", "/api/plugins/matter/action")).status, 200);
  assert.equal((await asMember("GET", "/api/plugins/frigate/state")).status, 200);
  assert.equal((await asMember("POST", "/api/plugins/frigate/action")).status, 403);
  assert.equal((await asMember("GET", "/api/plugins/proxmox-ve/state")).status, 403);

  // Activity feed hides system/proxmox events from family member.
  const memberActivity = (await (await asMember("GET", "/api/activity")).json()) as {
    events: Array<{ title: string }>;
  };
  assert.deepEqual(
    memberActivity.events.map((e) => e.title),
    ["Blinds opened"],
  );

  const updateRes = await asAdmin("PUT", "/api/admin/permissions", {
    ...overview.permissions,
    plugins: {
      ...overview.permissions.plugins,
      matter: "control",
      frigate: "read",
      "proxmox-ve": "read",
    },
    showActivity: true,
    allowSpeech: false,
  });
  assert.equal(updateRes.status, 200);
  assert.equal((await asMember("GET", "/api/plugins/proxmox-ve/state")).status, 200);
  assert.equal((await asMember("POST", "/api/plugins/proxmox-ve/action")).status, 403);
  assert.equal((await asMember("POST", "/speak", { message: "hi" })).status, 403);

  // Admin cannot disable self; disabling member immediately revokes member's session.
  assert.equal(
    (await asAdmin("PATCH", `/api/admin/users/${adminUser.id}`, { disabled: true })).status,
    400,
  );
  assert.equal(
    (await asAdmin("PATCH", `/api/admin/users/${memberUser.id}`, { disabled: true })).status,
    200,
  );
  assert.equal((await asMember("GET", "/api/status")).status, 401);
});

test("isolates throwing plugin alerts/pills, enforces /api/notifications permissions, validates UUIDs, and hardens /mcp and SSE", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const events = new EventBus();
  const notifier = new Notifier({ db });
  notifier.speaker = { defaultDevice: "kitchen", speak: async () => {} };
  await notifier.send({ mode: "announce", message: "Front door", source: "frigate" });
  await notifier.send({ mode: "speak", message: "Blinds moved", source: "matter" });
  await notifier.flush();

  const { hub: config } = parseConfig(`
apiToken: admin-secret
oidc:
  issuer: https://auth.example.com
  clientId: hub
  clientSecret: sec
  publicUrl: https://hub.example.com
database:
  url: postgres://unused
`);

  const host = new PluginHost(
    {
      events,
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (req) => notifier.send(req),
    },
    async (id) => ({
      settings: z.object({}),
      setup: () =>
        id === "broken"
          ? {
              alerts: () => {
                throw new Error("alerts exploded");
              },
              pill: () => {
                throw new Error("pill exploded");
              },
            }
          : {
              alerts: () => [`${id} ok alert`],
              pill: () => ({ text: "ok", tone: "ok" }),
            },
    }),
  );
  await host.loadAll({ broken: {}, matter: {}, frigate: {} });

  const permissions = new PermissionManager(
    ["broken", "matter", "frigate"],
    config.links,
    undefined,
    "admin",
    db,
  );
  const memberUser = await authStore.upsertUserFromOidc({
    sub: "m-restricted",
    name: "Guest",
    role: "member",
  });
  const memberSess = await authStore.createSession({
    userId: memberUser.id,
    kind: "bearer",
    ttlMs: 3_600_000,
  });

  const app = createApp({
    config,
    host,
    notifier,
    events,
    authStore,
    permissions,
    syncPocketIdGroups: async () => {
      throw new Error("pocket id down");
    },
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });

  const adminHeaders = {
    authorization: "Bearer admin-secret",
    "content-type": "application/json",
  };
  const memberHeaders = { authorization: `Bearer ${memberSess.token}` };

  // Throwing plugin alerts()/pill() must not break /api/status or other plugins.
  const statusRes = await app.request("/api/status", { headers: adminHeaders });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.headers.get("cache-control"), "no-store");
  const status = (await statusRes.json()) as {
    alerts: Array<{ plugin: string; message: string }>;
    plugins: Array<{ id: string; pill?: unknown }>;
  };
  assert.ok(
    status.alerts.some(
      (a) => a.plugin === "broken" && /Could not check broken alerts/.test(a.message),
    ),
  );
  assert.ok(status.alerts.some((a) => a.plugin === "matter" && a.message === "matter ok alert"));
  assert.equal(status.plugins.find((p) => p.id === "broken")?.pill, undefined);
  assert.deepEqual(status.plugins.find((p) => p.id === "matter")?.pill, { text: "ok", tone: "ok" });

  // Non-UUID IDs return 404 (not 500), and Pocket ID sync failures return 502.
  assert.equal(
    (
      await app.request("/api/admin/users/not-a-uuid", {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ disabled: true }),
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await app.request("/api/admin/users/not-a-uuid/overrides", {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({ overrides: { showActivity: false } }),
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await app.request("/api/auth/sessions/not-a-uuid", {
        method: "DELETE",
        headers: memberHeaders,
      })
    ).status,
    404,
  );
  assert.equal(
    (await app.request("/api/admin/sync-groups", { method: "POST", headers: adminHeaders })).status,
    502,
  );

  // /api/notifications enforces permissions and excludes forbidden plugin sources.
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    showActivity: true,
    allowSpeech: false,
    plugins: { broken: "none", matter: "read", frigate: "none" },
  });
  const allowedNotifRes = await app.request("/api/notifications", { headers: memberHeaders });
  assert.equal(allowedNotifRes.status, 200);
  const allowedNotifs = (await allowedNotifRes.json()) as {
    notifications: Array<{ source: string }>;
  };
  assert.deepEqual(
    allowedNotifs.notifications.map((n) => n.source),
    ["matter"],
  );

  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    showActivity: false,
    allowSpeech: false,
    plugins: { broken: "none", matter: "read", frigate: "none" },
  });
  assert.equal((await app.request("/api/notifications", { headers: memberHeaders })).status, 403);

  // /api/auth/callback sanitizes unknown error codes and sets Cache-Control: no-store.
  const spoofedCb = await app.request("/api/auth/callback?error=Call%20scam%20number");
  assert.equal(spoofedCb.status, 302);
  assert.equal(spoofedCb.headers.get("location"), "/?authError=auth_failed");
  assert.equal(spoofedCb.headers.get("cache-control"), "no-store");

  // /mcp rejects empty/oversized batches and sets Allow: POST on 405.
  const mcpGet = await app.request("/mcp", { headers: adminHeaders });
  assert.equal(mcpGet.status, 405);
  assert.equal(mcpGet.headers.get("allow"), "POST");
  assert.equal(
    (await app.request("/mcp", { method: "POST", headers: adminHeaders, body: "[]" })).status,
    400,
  );
  assert.equal(
    (
      await app.request("/mcp", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ id: i, method: "ping" }))),
      })
    ).status,
    400,
  );

  // SSE /api/events filters out topics the member cannot access.
  const controller = new AbortController();
  const sseRes = await app.request("/api/events", {
    headers: memberHeaders,
    signal: controller.signal,
  });
  const reader = sseRes.body?.getReader();
  assert.ok(reader);
  const decoder = new TextDecoder();
  assert.equal(decoder.decode((await reader.read()).value), ": connected\n\n");
  events.emit("invalidate", { topic: "frigate" });
  events.emit("invalidate", { topic: "matter" });
  const firstEvent = decoder.decode((await reader.read()).value);
  assert.equal(firstEvent, 'event: invalidate\ndata: {"topic":"matter"}\n\n');
  controller.abort();
  await reader.cancel();
});

test("refreshes hub_session Set-Cookie header when a web cookie session slides", async (t) => {
  const { db } = await openTestDb(t);
  let nowMs = Date.parse("2026-12-01T00:00:00Z");
  const authStore = new PostgresAuthStore(db, () => nowMs);
  const user = await authStore.upsertUserFromOidc({ sub: "web-u", name: "Web", role: "admin" });
  const dayMs = 24 * 60 * 60_000;
  const session = await authStore.createSession({
    userId: user.id,
    kind: "cookie",
    ttlMs: 10 * dayMs,
  });

  const { hub: config } = parseConfig(`
oidc:
  issuer: https://auth.example.com
  clientId: hub
  clientSecret: sec
  publicUrl: https://hub.example.com
  sessionTtlDays: 10
database:
  url: postgres://unused
`);
  const host = new PluginHost({
    events: new EventBus(),
    mqtt: null,
    store: () => createMemoryStore(),
    notify: async () => ({ status: "sent" }),
  });
  const app = createApp({
    config,
    host,
    notifier: new Notifier(),
    authStore,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });

  const cookieHeader = { cookie: `__Host-hub_session=${session.token}` };
  // Before 1h slide touch interval: no Set-Cookie refresh header.
  const firstStatus = await app.request("/api/status", { headers: cookieHeader });
  assert.equal(firstStatus.status, 200);
  assert.equal(firstStatus.headers.get("set-cookie"), null);

  // Advance 2 hours: session slides and emits refreshed Set-Cookie on /api/status.
  nowMs += 2 * 60 * 60_000;
  const slidStatus = await app.request("/api/status", { headers: cookieHeader });
  assert.equal(slidStatus.status, 200);
  assert.match(
    slidStatus.headers.get("set-cookie") ?? "",
    new RegExp(
      `__Host-hub_session=${session.token}; Path=/; Max-Age=864000; HttpOnly; SameSite=Lax; Secure`,
    ),
  );

  // Advance another 2 hours: /api/auth/me also emits refreshed Set-Cookie.
  nowMs += 2 * 60 * 60_000;
  const slidMe = await app.request("/api/auth/me", { headers: cookieHeader });
  assert.equal(slidMe.status, 200);
  assert.match(
    slidMe.headers.get("set-cookie") ?? "",
    new RegExp(
      `__Host-hub_session=${session.token}; Path=/; Max-Age=864000; HttpOnly; SameSite=Lax; Secure`,
    ),
  );

  // Advance another 2 hours: GET /api/auth/sessions also emits refreshed Set-Cookie.
  nowMs += 2 * 60 * 60_000;
  const slidSessions = await app.request("/api/auth/sessions", { headers: cookieHeader });
  assert.equal(slidSessions.status, 200);
  assert.match(
    slidSessions.headers.get("set-cookie") ?? "",
    new RegExp(
      `__Host-hub_session=${session.token}; Path=/; Max-Age=864000; HttpOnly; SameSite=Lax; Secure`,
    ),
  );

  // Deleting another session after sliding refreshes the current cookie; deleting current clears it.
  const otherSession = await authStore.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: 10 * dayMs,
  });
  nowMs += 2 * 60 * 60_000;
  const delOther = await app.request(`/api/auth/sessions/${otherSession.sessionId}`, {
    method: "DELETE",
    headers: { ...cookieHeader, origin: "https://hub.example.com" },
  });
  assert.equal(delOther.status, 200);
  assert.match(
    delOther.headers.get("set-cookie") ?? "",
    new RegExp(
      `__Host-hub_session=${session.token}; Path=/; Max-Age=864000; HttpOnly; SameSite=Lax; Secure`,
    ),
  );

  nowMs += 2 * 60 * 60_000;
  const delSelf = await app.request(`/api/auth/sessions/${session.sessionId}`, {
    method: "DELETE",
    headers: { ...cookieHeader, origin: "https://hub.example.com" },
  });
  assert.equal(delSelf.status, 200);
  assert.match(
    delSelf.headers.get("set-cookie") ?? "",
    /^__Host-hub_session=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax; Secure$/,
  );
});

test("CSP includes exact SHA-256 hash of inline index.html script without unsafe-inline", async () => {
  const publicDir = fileURLToPath(new URL("../../client/public", import.meta.url));
  const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  const expectedHashes = collectInlineScriptHashes(indexHtml);
  assert.equal(expectedHashes.length, 1);

  const { request } = await setup({ webDir: publicDir });
  const res = await request("/");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.ok(csp.includes(`script-src 'self' ${expectedHashes[0]}`), csp);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
});

test("uses non-prefixed cookies without Secure on HTTP OIDC origins", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  let state = "";
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl(params) {
      state = params.state;
      return `http://auth.local/authorize?state=${state}`;
    },
    async exchangeCode() {
      return { sub: "http-user", name: "Local Dev", role: "member", groups: [] };
    },
  };
  const { app } = await setup({
    authStore,
    oidcClient,
    authYaml: `
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: http://auth.local
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: http://localhost:8080
`,
  });

  const loginRes = await app.request("/api/auth/login");
  assert.equal(loginRes.status, 302);
  const rawTxCookie = loginRes.headers.get("set-cookie") ?? "";
  assert.match(rawTxCookie, /^hub_oidc_tx=[^;]+; Path=\/; .*HttpOnly; SameSite=Lax$/);
  assert.doesNotMatch(rawTxCookie, /; Secure\b/);

  const cbRes = await app.request(`/api/auth/callback?code=ok&state=${state}`, {
    headers: { cookie: rawTxCookie.split(";")[0] },
  });
  assert.equal(cbRes.status, 302);
  const rawSession = cbRes.headers.getSetCookie().find((item) => item.startsWith("hub_session="));
  assert.ok(rawSession);
  assert.doesNotMatch(rawSession, /; Secure\b/);

  const statusRes = await app.request("/api/status", {
    headers: { cookie: rawSession.split(";")[0] },
  });
  assert.equal(statusRes.status, 200);
});

test("binds mobile OIDC handoff codes with PKCE S256 while preserving legacy exchange", async (t) => {
  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  let state = "";
  const oidcClient: OidcClient = {
    async buildAuthorizationUrl(params) {
      state = params.state;
      return `https://auth.example.com/authorize?state=${state}`;
    },
    async exchangeCode() {
      return { sub: "pkce-user", name: "Mobile User", role: "member", groups: [] };
    },
  };
  const { app } = await setup({
    authStore,
    oidcClient,
    authYaml: `
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`,
  });

  // Invalid or web-only codeChallenge is rejected at /login with 400.
  assert.equal(
    (await app.request("/api/auth/login?redirectUri=hub%3A%2F%2Fauth%2Fcallback&codeChallenge=bad"))
      .status,
    400,
  );
  const validChallenge = crypto.createHash("sha256").update("a".repeat(43)).digest("base64url");
  assert.equal((await app.request(`/api/auth/login?codeChallenge=${validChallenge}`)).status, 400);

  const startMobileLogin = async (codeChallenge?: string) => {
    const query = new URLSearchParams({ redirectUri: "hub://auth/callback" });
    if (codeChallenge) query.set("codeChallenge", codeChallenge);
    const loginRes = await app.request(`/api/auth/login?${query}`);
    assert.equal(loginRes.status, 302);
    const txCookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];
    const cbRes = await app.request(`/api/auth/callback?code=ok&state=${state}`, {
      headers: { cookie: txCookie },
    });
    assert.equal(cbRes.status, 302);
    const handoffUrl = new URL(cbRes.headers.get("location") ?? "");
    const code = handoffUrl.searchParams.get("code");
    assert.ok(code);
    return code;
  };

  // PKCE-bound handoff succeeds with matching verifier.
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const codeOk = await startMobileLogin(challenge);
  const okRes = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: codeOk, codeVerifier: verifier, deviceName: "New iPhone" }),
  });
  assert.equal(okRes.status, 200);
  const exchanged = (await okRes.json()) as { token: string };
  assert.ok(exchanged.token);

  // PKCE-bound handoff rejects missing verifier with 401.
  const codeMissing = await startMobileLogin(challenge);
  const missingRes = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: codeMissing }),
  });
  assert.equal(missingRes.status, 401);

  // PKCE-bound handoff rejects mismatched verifier with 401.
  const codeWrong = await startMobileLogin(challenge);
  const wrongRes = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code: codeWrong,
      codeVerifier: crypto.randomBytes(32).toString("base64url"),
    }),
  });
  assert.equal(wrongRes.status, 401);

  // Legacy mobile handoff (no codeChallenge) still succeeds when no codeVerifier is sent.
  const legacyCode = await startMobileLogin();
  const legacyRes = await app.request("/api/auth/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: legacyCode }),
  });
  assert.equal(legacyRes.status, 200);
});

test("enforces CSRF protection on unsafe methods when DEV_BYPASS_AUTH is enabled", async (t) => {
  const { NODE_ENV, DEV_BYPASS_AUTH } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ NODE_ENV, DEV_BYPASS_AUTH })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.NODE_ENV = "development";
  process.env.DEV_BYPASS_AUTH = "true";

  let toggled = 0;
  const { app } = await setup({
    plugins: {
      lamp: {
        routes(r) {
          r.post("/toggle", (c) => {
            toggled += 1;
            return c.json({ toggled });
          });
        },
      },
    },
  });

  // Safe GET is allowed.
  assert.equal((await app.request("/api/status")).status, 200);

  // Cross-site Origin and missing Origin/Sec-Fetch-Site are blocked on unsafe methods.
  assert.equal(
    (
      await app.request("http://127.0.0.1:8080/api/plugins/lamp/toggle", {
        method: "POST",
        headers: { origin: "https://evil.example.com" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await app.request("http://127.0.0.1:8080/api/plugins/lamp/toggle", { method: "POST" })).status,
    403,
  );
  assert.equal(
    (
      await app.request("http://127.0.0.1:8080/api/auth/logout", {
        method: "POST",
        headers: { origin: "https://evil.example.com" },
      })
    ).status,
    403,
  );

  // Same-origin Origin or Sec-Fetch-Site: same-origin succeeds.
  assert.equal(
    (
      await app.request("http://127.0.0.1:8080/api/plugins/lamp/toggle", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:8080" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("http://127.0.0.1:8080/api/plugins/lamp/toggle", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
      })
    ).status,
    200,
  );
  assert.equal(toggled, 2);
});

test("enforces per-tool MCP permissions, filters get_recent_activity for non-admin tokens, and audits control calls", async () => {
  const activity = new ActivityLog();
  activity.record("matter", { category: "home", title: "Blinds opened", tone: "ok" });
  activity.record("kubernetes", { category: "system", title: "Node ready", tone: "ok" });
  activity.record("gate-lock", {
    category: "security",
    title: "Gate unlocked by Max",
    tone: "warn",
  });
  activity.record("frigate", { category: "security", title: "Person on porch", tone: "warn" });
  activity.record("frigate", { category: "notify", title: "Someone is at the door", tone: "ok" });

  const matterPlugin: PluginParts = {
    tools: [
      defineTool({
        name: "get_matter_status",
        description: "Get matter status.",
        access: "read",
        inputSchema: z.object({}),
        run: async () => JSON.stringify({ ok: true }),
      }),
      defineTool({
        name: "control_blinds",
        description: "Control blinds.",
        access: "control",
        inputSchema: z.object({ action: z.string(), fail: z.boolean().default(false) }),
        run: async ({ action, fail }) => {
          if (fail) throw new Error("bridge offline");
          return `Blinds ${action}`;
        },
      }),
    ],
  };

  const { app } = await setup({
    activity,
    plugins: { matter: matterPlugin, frigate: {}, "gate-lock": {} },
    authYaml: `
tokens:
  notifyOnly:
    token: tok-notify-mcp
    scopes: [notify, mcp]
  notifyReader:
    token: tok-notify-mcp-read
    scopes: [notify, mcp, read]
  agent:
    token: tok-agent
    scopes: [mcp, read, control]
  adminTok:
    token: tok-admin
    scopes: [admin]
`,
  });

  const postMcp = async (token: string, body: unknown) => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  // [notify, mcp] can ONLY list & call speak/announce.
  const listNotifyOnly = (await postMcp("tok-notify-mcp", rpc("tools/list"))) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.deepEqual(
    listNotifyOnly.result.tools.map((t) => t.name),
    ["speak", "announce"],
  );
  const deniedActivity = (await postMcp(
    "tok-notify-mcp",
    rpc("tools/call", { name: "get_recent_activity", arguments: {} }),
  )) as { error: { code: number; message: string } };
  assert.equal(deniedActivity.error.code, -32003);
  assert.match(deniedActivity.error.message, /Forbidden/);

  // [notify, mcp, read] (NOTIFY_API_TOKEN profile) lists speech + read tools, blocks control tools.
  const listNotifyReader = (await postMcp("tok-notify-mcp-read", rpc("tools/list"))) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.deepEqual(
    listNotifyReader.result.tools.map((t) => t.name),
    ["speak", "announce", "get_recent_activity", "get_matter_status"],
  );
  const deniedControl = (await postMcp(
    "tok-notify-mcp-read",
    rpc("tools/call", { name: "control_blinds", arguments: { action: "open" } }),
  )) as { error: { code: number; message: string } };
  assert.equal(deniedControl.error.code, -32003);

  // get_recent_activity for non-admin read token excludes gate-lock, frigate, and security events.
  const readerActivityRes = (await postMcp(
    "tok-notify-mcp-read",
    rpc("tools/call", { name: "get_recent_activity", arguments: { limit: 25 } }),
  )) as { result: { content: Array<{ text: string }> } };
  const readerEvents = (
    JSON.parse(readerActivityRes.result.content[0].text) as {
      events: Array<{ source: string; title: string }>;
    }
  ).events;
  assert.deepEqual(
    readerEvents.map((e) => e.title),
    ["Node ready", "Blinds opened"],
  );

  // Even querying category=security directly returns empty for non-admin read token.
  const readerSecurityRes = (await postMcp(
    "tok-notify-mcp-read",
    rpc("tools/call", { name: "get_recent_activity", arguments: { category: "security" } }),
  )) as { result: { content: Array<{ text: string }> } };
  assert.deepEqual(
    (JSON.parse(readerSecurityRes.result.content[0].text) as { events: unknown[] }).events,
    [],
  );

  // Admin token sees all tools and all activity including gate-lock and frigate.
  const adminActivityRes = (await postMcp(
    "tok-admin",
    rpc("tools/call", { name: "get_recent_activity", arguments: { limit: 25 } }),
  )) as { result: { content: Array<{ text: string }> } };
  const adminEvents = (
    JSON.parse(adminActivityRes.result.content[0].text) as { events: Array<{ title: string }> }
  ).events;
  assert.equal(adminEvents.length, 5);

  // Calling speak via MCP does not emit a duplicate "MCP: speak" audit entry; read tools emit none.
  const beforeCount = activity.list().length;
  await postMcp(
    "tok-notify-mcp-read",
    rpc("tools/call", { name: "speak", arguments: { message: "hello" } }),
  );
  await postMcp(
    "tok-notify-mcp-read",
    rpc("tools/call", { name: "get_matter_status", arguments: {} }),
  );
  assert.equal(activity.list().length, beforeCount);

  // Control tools via named token record central MCP audit entries on both success and failure.
  const controlOk = (await postMcp(
    "tok-agent",
    rpc("tools/call", { name: "control_blinds", arguments: { action: "open" } }),
  )) as { result: { content: Array<{ text: string }> } };
  assert.equal(controlOk.result.content[0].text, "Blinds open");

  const controlFail = (await postMcp(
    "tok-agent",
    rpc("tools/call", { name: "control_blinds", arguments: { action: "open", fail: true } }),
  )) as { result: { isError: boolean } };
  assert.equal(controlFail.result.isError, true);

  const audited = activity.list().filter((e) => e.title.startsWith("MCP: "));
  assert.deepEqual(
    audited.map(({ source, category, title, detail, tone }) => ({
      source,
      category,
      title,
      detail,
      tone,
    })),
    [
      {
        source: "matter",
        category: "home",
        title: "MCP: control_blinds",
        detail: "By token:agent (failed: bridge offline)",
        tone: "err",
      },
      {
        source: "matter",
        category: "home",
        title: "MCP: control_blinds",
        detail: "By token:agent",
        tone: "ok",
      },
    ],
  );
});

test("rate-limits /mcp, /speak, and /announce per caller with 429 and Retry-After", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { app } = await setup({
    mcpRateLimit: { max: 2, windowMs: 60_000 },
    notifyRateLimit: { max: 2, windowMs: 60_000 },
    authYaml: `
tokens:
  callerA:
    token: tok-a
    scopes: [notify, mcp]
  callerB:
    token: tok-b
    scopes: [notify, mcp]
`,
  });

  const callMcp = (token: string) =>
    app.request("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(rpc("ping")),
    });
  const callNotify = (token: string, path: "/speak" | "/announce") =>
    app.request(path, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ message: "hi" }),
    });

  // /mcp rate limit per caller
  assert.equal((await callMcp("tok-a")).status, 200);
  assert.equal((await callMcp("tok-a")).status, 200);
  const limitedMcp = await callMcp("tok-a");
  assert.equal(limitedMcp.status, 429);
  assert.ok(Number(limitedMcp.headers.get("retry-after")) >= 1);
  // Distinct caller still allowed.
  assert.equal((await callMcp("tok-b")).status, 200);

  // /speak and /announce share the notify bucket (independent from /mcp)
  assert.equal((await callNotify("tok-a", "/speak")).status, 200);
  assert.equal((await callNotify("tok-a", "/announce")).status, 200);
  const limitedNotify = await callNotify("tok-a", "/speak");
  assert.equal(limitedNotify.status, 429);
  assert.ok(Number(limitedNotify.headers.get("retry-after")) >= 1);
  // Distinct caller still allowed.
  assert.equal((await callNotify("tok-b", "/announce")).status, 200);
});

test("charges MCP rate limiter per JSON-RPC batch item", async (t) => {
  t.mock.method(console, "warn", () => {});
  let calls = 0;
  const counter: PluginParts = {
    tools: [
      defineTool({
        name: "count_ping",
        description: "Count calls.",
        access: "read",
        inputSchema: z.object({}),
        run: async () => {
          calls += 1;
          return String(calls);
        },
      }),
    ],
  };

  const { app } = await setup({
    plugins: { counter },
    mcpRateLimit: { max: 50, windowMs: 60_000 },
  });

  const postBatch = (size: number) =>
    app.request("/mcp", {
      method: "POST",
      headers: { authorization: "Bearer secret", "content-type": "application/json" },
      body: JSON.stringify(
        Array.from({ length: size }, (_, i) =>
          rpc("tools/call", { name: "count_ping", arguments: {} }, i + 1),
        ),
      ),
    });

  // A 50-item batch consumes all 50 units in the window.
  const first = await postBatch(50);
  assert.equal(first.status, 200);
  assert.equal(calls, 50);

  // The very next single request is rate-limited before invoking any tool.
  const nextSingle = await app.request("/mcp", {
    method: "POST",
    headers: { authorization: "Bearer secret", "content-type": "application/json" },
    body: JSON.stringify(rpc("tools/call", { name: "count_ping", arguments: {} })),
  });
  assert.equal(nextSingle.status, 429);
  assert.ok(Number(nextSingle.headers.get("retry-after")) >= 1);
  assert.equal(calls, 50);

  // A batch larger than the remaining budget is rejected without executing any items.
  const { app: smallApp } = await setup({
    plugins: { counter },
    mcpRateLimit: { max: 60, windowMs: 60_000 },
  });
  const sendSmall = (size: number) =>
    smallApp.request("/mcp", {
      method: "POST",
      headers: { authorization: "Bearer secret", "content-type": "application/json" },
      body: JSON.stringify(
        Array.from({ length: size }, (_, i) =>
          rpc("tools/call", { name: "count_ping", arguments: {} }, i + 1),
        ),
      ),
    });

  calls = 0;
  assert.equal((await sendSmall(50)).status, 200);
  assert.equal(calls, 50);
  const secondBatch = await sendSmall(50);
  assert.equal(secondBatch.status, 429);
  assert.ok(Number(secondBatch.headers.get("retry-after")) >= 1);
  assert.equal(calls, 50);
});
