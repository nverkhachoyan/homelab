import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { z } from "zod";
import { createRpcHandler, defineTool, HUB_VERSION } from "./rpc.js";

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
