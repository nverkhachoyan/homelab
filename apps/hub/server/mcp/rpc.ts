import fs from "node:fs";
import { z } from "zod";
import { errorMessage } from "../errors.js";

export interface McpTool {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  run(args: unknown): Promise<string>;
}

/** Defines a type-safe MCP tool whose arguments are validated and described by a Zod schema. */
export function defineTool<Schema extends z.ZodType>(tool: {
  name: string;
  description: string;
  inputSchema: Schema;
  run(args: z.output<Schema>): Promise<string>;
}): McpTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    run: (args) => tool.run(args as z.output<Schema>),
  };
}

const PROTOCOL_VERSION = "2025-06-18";
const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;

function readHubVersion(): string {
  for (const relative of ["../../../package.json", "../../package.json"]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), "utf8")) as {
        version?: string;
      };
      if (pkg.version) return pkg.version;
    } catch {
      // Try next relative location (dist/ vs src/).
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

export function createRpcHandler(tools: McpTool[]) {
  const byName = new Map<string, McpTool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) {
      throw new Error(`Duplicate MCP tool name: "${tool.name}"`);
    }
    byName.set(tool.name, tool);
  }

  const toolList = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: toInputJsonSchema(tool.inputSchema),
  }));

  return async function handleRpc(request: JsonRpcRequest | null): Promise<unknown> {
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
      case "tools/list":
        return succeed({ tools: toolList });
      case "tools/call": {
        const tool = typeof params?.name === "string" ? byName.get(params.name) : undefined;
        if (!tool) return fail(INVALID_PARAMS, `Unknown tool: ${String(params?.name)}`);
        const parsed = tool.inputSchema.safeParse(params?.arguments ?? {});
        if (!parsed.success) {
          return succeed(toolResult(z.prettifyError(parsed.error), true));
        }
        try {
          return succeed(toolResult(await tool.run(parsed.data)));
        } catch (err) {
          return succeed(toolResult(errorMessage(err), true));
        }
      }
      default:
        return fail(METHOD_NOT_FOUND, `Method not found: ${String(method)}`);
    }
  };
}
