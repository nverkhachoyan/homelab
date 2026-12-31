import { Hono } from "hono";
import { createRpcHandler, type JsonRpcRequest, type McpTool } from "./rpc.js";

const MAX_BATCH_SIZE = 50;

function isRecord(value: unknown): value is JsonRpcRequest {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createMcpRoutes(tools: McpTool[]): Hono {
  const app = new Hono();
  const handleRpc = createRpcHandler(tools);

  app.post("/mcp", async (c) => {
    const payload: unknown = await c.req.json().catch(() => undefined);
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return c.json({ error: "batch must not be empty" }, 400);
      }
      if (payload.length > MAX_BATCH_SIZE) {
        return c.json({ error: `batch exceeds maximum size of ${MAX_BATCH_SIZE}` }, 400);
      }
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
        const response = await handleRpc(item);
        if (response !== null) responses.push(response);
      }
      return responses.length > 0 ? c.json(responses) : c.body(null, 202);
    }
    if (!isRecord(payload)) {
      return c.json({ error: "body must be JSON" }, 400);
    }
    const response = await handleRpc(payload);
    return response === null ? c.body(null, 202) : c.json(response);
  });

  app.all("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "use POST" }, 405);
  });

  return app;
}
