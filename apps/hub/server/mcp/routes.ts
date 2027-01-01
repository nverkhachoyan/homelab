import { type Context, Hono } from "hono";
import type { ActivityLog } from "../activity.js";
import type { PermissionManager } from "../permissions.js";
import type { CallerRateLimitChecker } from "../rate-limit.js";
import type { AppEnv } from "../routes/context.js";
import {
  canRunMcpTool,
  createRpcHandler,
  type JsonRpcRequest,
  type McpTool,
  type McpToolContext,
} from "./rpc.js";

const MAX_BATCH_SIZE = 50;

function isRecord(value: unknown): value is JsonRpcRequest {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface McpRoutesOptions {
  permissions?: PermissionManager;
  activity?: ActivityLog;
  resolveContext?: (c: Context<AppEnv>) => McpToolContext;
  rateLimit?: CallerRateLimitChecker;
}

export function createMcpRoutes(tools: McpTool[], options: McpRoutesOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { permissions, activity, resolveContext, rateLimit } = options;
  const handleRpc = createRpcHandler(tools, {
    canAccess: permissions
      ? (tool, context) => (context ? canRunMcpTool(tool, context.principal, permissions) : false)
      : undefined,
    onToolCall: activity
      ? ({ tool, context, ok, error }) => {
          if (!tool.mutatesState || tool.access !== "control") return;
          // MCP control tool invocations intentionally record directly to the activity log,
          // bypassing per-plugin `muteActivity`, so agent-driven mutations remain auditable.
          const actor = context?.actor ?? "mcp";
          activity.record(tool.pluginId ?? "mcp", {
            category: "home",
            title: `MCP: ${tool.name}`,
            detail: ok ? `By ${actor}` : `By ${actor} (failed: ${error ?? "unknown error"})`,
            tone: ok ? "ok" : "err",
          });
        }
      : undefined,
  });

  app.post("/mcp", async (c) => {
    const context = resolveContext?.(c);
    const payload: unknown = await c.req.json().catch(() => undefined);
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        const limited = rateLimit?.(c, 1);
        if (limited) return limited;
        return c.json({ error: "batch must not be empty" }, 400);
      }
      if (payload.length > MAX_BATCH_SIZE) {
        const limited = rateLimit?.(c, 1);
        if (limited) return limited;
        return c.json({ error: `batch exceeds maximum size of ${MAX_BATCH_SIZE}` }, 400);
      }
      const limited = rateLimit?.(c, payload.length);
      if (limited) return limited;
      const responses: unknown[] = [];
      for (const item of payload) {
        if (!isRecord(item)) {
          responses.push({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "Invalid Request" },
          });
          continue;
        }
        const response = await handleRpc(item, context);
        if (response !== null) responses.push(response);
      }
      return responses.length > 0 ? c.json(responses) : c.body(null, 202);
    }
    const limited = rateLimit?.(c, 1);
    if (limited) return limited;
    if (!isRecord(payload)) {
      return c.json({ error: "body must be JSON" }, 400);
    }
    const response = await handleRpc(payload, context);
    return response === null ? c.body(null, 202) : c.json(response);
  });

  app.all("/mcp", (c) => {
    const limited = rateLimit?.(c, 1);
    if (limited) return limited;
    c.header("Allow", "POST");
    return c.json({ error: "use POST" }, 405);
  });

  return app;
}
