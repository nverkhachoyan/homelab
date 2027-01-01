import fs from "node:fs";
import { z } from "zod";
import { hasScope } from "../auth.js";
import { errorMessage } from "../errors.js";
import type { PermissionManager, Principal } from "../permissions.js";

export type McpToolAccess = "notify" | "read" | "control";

export interface McpToolContext {
  principal: Principal;
  actor: string;
}

export interface McpTool {
  name: string;
  description: string;
  access: McpToolAccess;
  pluginId?: string;
  mutatesState: boolean;
  inputSchema: z.ZodType;
  run(args: unknown, context?: McpToolContext): Promise<string>;
}

/** Defines a type-safe MCP tool whose arguments are validated and described by a Zod schema. */
export function defineTool<Schema extends z.ZodType>(tool: {
  name: string;
  description: string;
  access?: McpToolAccess;
  pluginId?: string;
  mutatesState?: boolean;
  inputSchema: Schema;
  run(args: z.output<Schema>, context?: McpToolContext): Promise<string>;
}): McpTool {
  const access: McpToolAccess = tool.access ?? "control";
  return {
    name: tool.name,
    description: tool.description,
    access,
    ...(tool.pluginId ? { pluginId: tool.pluginId } : {}),
    mutatesState: tool.mutatesState ?? access !== "read",
    inputSchema: tool.inputSchema,
    run: (args, context) => tool.run(args as z.output<Schema>, context),
  };
}

/** Checks whether the authenticated principal is allowed to list and invoke the given MCP tool. */
export function canRunMcpTool(
  tool: Pick<McpTool, "access" | "pluginId">,
  principal: Principal,
  perms: PermissionManager,
): boolean {
  switch (tool.access) {
    case "notify":
      return perms.canSpeak(principal);
    case "read":
      if (tool.pluginId) return perms.canAccessPlugin(principal, tool.pluginId, "read");
      return perms.canViewActivity(principal);
    case "control":
      if (!hasScope(principal.scopes, "control")) return false;
      if (tool.pluginId) return perms.canAccessPlugin(principal, tool.pluginId, "control");
      return !principal.user || perms.isAdmin(principal);
  }
}

const PROTOCOL_VERSION = "2025-06-18";
const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;
const FORBIDDEN = -32003;

function readHubVersion(): string {
  for (const relative of ["../../../package.json", "../../package.json"]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), "utf8")) as {
        version?: string;
      };
      if (pkg.version) return pkg.version;
    } catch {
      // Try the next location: compiled code is one folder deeper (dist/server/mcp/) than source.
    }
  }
  return "0.0.0";
}

export const HUB_VERSION = readHubVersion();

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function toolResult(text: string, isError = false) {
  return { content: [{ type: "text", text }], ...(isError ? { isError } : {}) };
}

function toInputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _schema, ...jsonSchema } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  return jsonSchema;
}

export interface RpcToolCallEvent {
  tool: McpTool;
  args: unknown;
  context?: McpToolContext;
  ok: boolean;
  error?: string;
}

export interface RpcHandlerOptions {
  canAccess?: (tool: McpTool, context?: McpToolContext) => boolean;
  onToolCall?: (event: RpcToolCallEvent) => void;
}

export function createRpcHandler(tools: McpTool[], options: RpcHandlerOptions = {}) {
  const byName = new Map<string, McpTool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) {
      throw new Error(`Duplicate MCP tool name: "${tool.name}"`);
    }
    byName.set(tool.name, tool);
  }

  const toolEntries = tools.map((tool) => ({
    tool,
    descriptor: {
      name: tool.name,
      description: tool.description,
      inputSchema: toInputJsonSchema(tool.inputSchema),
    },
  }));

  return async function handleRpc(
    request: JsonRpcRequest | null,
    context?: McpToolContext,
  ): Promise<unknown> {
    const { method, id, params } = request ?? {};
    if (id === undefined || id === null) return null;

    const succeed = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string) => ({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    });

    switch (method) {
      case "initialize":
        return succeed({
          protocolVersion:
            typeof params?.protocolVersion === "string" ? params.protocolVersion : PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "homelab-hub", version: HUB_VERSION },
        });
      case "ping":
        return succeed({});
      case "tools/list": {
        const visible = options.canAccess
          ? toolEntries
              .filter(({ tool }) => options.canAccess?.(tool, context))
              .map(({ descriptor }) => descriptor)
          : toolEntries.map(({ descriptor }) => descriptor);
        return succeed({ tools: visible });
      }
      case "tools/call": {
        const tool = typeof params?.name === "string" ? byName.get(params.name) : undefined;
        if (!tool) return fail(INVALID_PARAMS, `Unknown tool: ${String(params?.name)}`);
        if (options.canAccess && !options.canAccess(tool, context)) {
          return fail(FORBIDDEN, `Forbidden: tool "${tool.name}" is not permitted`);
        }
        const parsed = tool.inputSchema.safeParse(params?.arguments ?? {});
        if (!parsed.success) {
          return succeed(toolResult(z.prettifyError(parsed.error), true));
        }
        try {
          const text = await tool.run(parsed.data, context);
          options.onToolCall?.({ tool, args: parsed.data, context, ok: true });
          return succeed(toolResult(text));
        } catch (err) {
          const message = errorMessage(err);
          options.onToolCall?.({ tool, args: parsed.data, context, ok: false, error: message });
          return succeed(toolResult(message, true));
        }
      }
      default:
        return fail(METHOD_NOT_FOUND, `Method not found: ${String(method)}`);
    }
  };
}
