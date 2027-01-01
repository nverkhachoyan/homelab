import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { z } from "zod";
import { PermissionManager } from "../permissions.js";
import { canRunMcpTool, createRpcHandler, defineTool, HUB_VERSION } from "./rpc.js";

const handle = createRpcHandler([
  defineTool({
    name: "echo",
    description: "Echo text.",
    inputSchema: z.object({
      text: z.string().trim().min(1).describe("Text to echo."),
      loud: z.boolean().default(false),
    }),
    run: async ({ text, loud }) => (loud ? text.toUpperCase() : text),
  }),
  defineTool({
    name: "broken",
    description: "Always fails.",
    inputSchema: z.object({}),
    run: async () => {
      throw new Error("nope");
    },
  }),
]);

const call = (name: string, args: Record<string, unknown> = { text: "hi" }) =>
  handle({ id: 1, method: "tools/call", params: { name, arguments: args } });

test("runs tools, applies defaults, and reports validation and runtime errors as tool results", async () => {
  assert.deepEqual(await call("echo", { text: " hi " }), {
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: "hi" }] },
  });
  assert.deepEqual(await call("echo", { text: "hi", loud: true }), {
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: "HI" }] },
  });
  assert.deepEqual(await call("broken", {}), {
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: "nope" }], isError: true },
  });

  const invalid = (await call("echo", { text: "   " })) as {
    result: { content: Array<{ text: string }>; isError: boolean };
  };
  assert.equal(invalid.result.isError, true);
  assert.match(invalid.result.content[0].text, /text/);
});

test("rejects unknown tools and methods, and ignores notifications", async () => {
  assert.equal(((await call("missing")) as { error: { code: number } }).error.code, -32602);
  const unknown = (await handle({ id: 2, method: "nope" })) as { error: { code: number } };
  assert.equal(unknown.error.code, -32601);
  assert.equal(await handle({ method: "notifications/initialized" }), null);
  assert.equal(await handle(null), null);
});

test("tool listings emit JSON Schema without exposing handlers", async () => {
  const listing = (await handle({ id: 3, method: "tools/list" })) as {
    result: { tools: Array<Record<string, unknown>> };
  };
  assert.deepEqual(Object.keys(listing.result.tools[0]), ["name", "description", "inputSchema"]);
  const schema = listing.result.tools[0].inputSchema as {
    type: string;
    required?: string[];
    properties?: Record<string, unknown>;
  };
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.required, ["text"]);
  assert.ok(schema.properties?.text && schema.properties?.loud);
});

test("rejects duplicate MCP tool names at startup", () => {
  const dup = defineTool({
    name: "dup",
    description: "",
    inputSchema: z.object({}),
    run: async () => "ok",
  });
  assert.throws(() => createRpcHandler([dup, dup]), /Duplicate MCP tool name: "dup"/);
});

test("syncs initialize serverInfo.version with package.json", async () => {
  const pkg = JSON.parse(
    fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  assert.equal(HUB_VERSION, pkg.version);
  const init = (await handle({ id: 4, method: "initialize" })) as {
    result: { serverInfo: { name: string; version: string } };
  };
  assert.deepEqual(init.result.serverInfo, { name: "homelab-hub", version: pkg.version });
});

test("defineTool defaults to fail-closed control access and mutatesState derived from access", () => {
  const defaultTool = defineTool({
    name: "unspecified",
    description: "",
    inputSchema: z.object({}),
    run: async () => "ok",
  });
  assert.equal(defaultTool.access, "control");
  assert.equal(defaultTool.mutatesState, true);

  const readTool = defineTool({
    name: "reader",
    description: "",
    access: "read",
    inputSchema: z.object({}),
    run: async () => "ok",
  });
  assert.equal(readTool.access, "read");
  assert.equal(readTool.mutatesState, false);

  const notifyTool = defineTool({
    name: "speaker",
    description: "",
    access: "notify",
    inputSchema: z.object({}),
    run: async () => "ok",
  });
  assert.equal(notifyTool.access, "notify");
  assert.equal(notifyTool.mutatesState, true);
});

test("enforces per-tool authorization on tools/list and tools/call and invokes onToolCall audit hook", async () => {
  const perms = new PermissionManager(["matter", "kubernetes", "gate-lock"], []);
  const auditEvents: Array<{ name: string; actor?: string; ok: boolean; error?: string }> = [];
  const tools = [
    defineTool({
      name: "speak",
      description: "Speak",
      access: "notify",
      inputSchema: z.object({ message: z.string() }),
      run: async ({ message }) => message,
    }),
    defineTool({
      name: "get_matter_status",
      description: "Read matter",
      access: "read",
      pluginId: "matter",
      inputSchema: z.object({}),
      run: async () => "ok",
    }),
    defineTool({
      name: "control_blinds",
      description: "Control blinds",
      access: "control",
      pluginId: "matter",
      inputSchema: z.object({ fail: z.boolean().default(false) }),
      run: async ({ fail }) => {
        if (fail) throw new Error("motor jammed");
        return "moved";
      },
    }),
    defineTool({
      name: "get_recent_activity",
      description: "Read activity",
      access: "read",
      inputSchema: z.object({}),
      run: async () => "[]",
    }),
  ];

  const rpc = createRpcHandler(tools, {
    canAccess: (tool, ctx) => (ctx ? canRunMcpTool(tool, ctx.principal, perms) : false),
    onToolCall: ({ tool, context, ok, error }) => {
      auditEvents.push({ name: tool.name, actor: context?.actor, ok, error });
    },
  });

  const notifyOnly = { principal: { scopes: ["notify", "mcp"] as const }, actor: "token:notify" };
  const notifyRead = {
    principal: { scopes: ["notify", "mcp", "read"] as const },
    actor: "token:notify",
  };
  const admin = { principal: { scopes: ["admin"] as const }, actor: "token:api" };

  // [notify, mcp] sees only speak; calling read or control fails with -32003 Forbidden.
  const listNotifyOnly = (await rpc({ id: 1, method: "tools/list" }, notifyOnly)) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.deepEqual(
    listNotifyOnly.result.tools.map((t) => t.name),
    ["speak"],
  );
  const deniedRead = (await rpc(
    { id: 2, method: "tools/call", params: { name: "get_matter_status", arguments: {} } },
    notifyOnly,
  )) as { error: { code: number; message: string } };
  assert.equal(deniedRead.error.code, -32003);
  assert.match(deniedRead.error.message, /Forbidden/);

  // [notify, mcp, read] sees speak + read tools, NOT control_blinds.
  const listNotifyRead = (await rpc({ id: 3, method: "tools/list" }, notifyRead)) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.deepEqual(
    listNotifyRead.result.tools.map((t) => t.name),
    ["speak", "get_matter_status", "get_recent_activity"],
  );
  const deniedControl = (await rpc(
    { id: 4, method: "tools/call", params: { name: "control_blinds", arguments: {} } },
    notifyRead,
  )) as { error: { code: number; message: string } };
  assert.equal(deniedControl.error.code, -32003);

  // Admin can list and invoke control_blinds; onToolCall fires on both ok and runtime error.
  await rpc(
    { id: 5, method: "tools/call", params: { name: "control_blinds", arguments: {} } },
    admin,
  );
  await rpc(
    { id: 6, method: "tools/call", params: { name: "control_blinds", arguments: { fail: true } } },
    admin,
  );
  assert.deepEqual(auditEvents, [
    { name: "control_blinds", actor: "token:api", ok: true, error: undefined },
    { name: "control_blinds", actor: "token:api", ok: false, error: "motor jammed" },
  ]);
});
