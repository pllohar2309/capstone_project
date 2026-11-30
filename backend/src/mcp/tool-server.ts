// Shared helper to register one contract-driven MCP tool. Input/output JSON Schemas come from mcp-tools.json, so the
// published tool surface and the runtime validation can never drift from the frozen spec.
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import { toolSpec, type ToolName } from "./tool-specs.js";

/** Thrown by a tool handler. `timeout` is retried by the gateway; everything else is final. */
export class ToolFailure extends Error {
  constructor(readonly kind: "timeout" | "unavailable" | "rejected", message: string) {
    super(message);
    this.name = "ToolFailure";
  }
}

export type ToolHandler<I, O> = (input: I) => Promise<O>;

export function createToolServer<I, O extends Record<string, unknown>>(tool: ToolName, handler: ToolHandler<I, O>, log?: (e: Record<string, unknown>) => void): McpServer {
  const spec = toolSpec(tool);
  const server = new McpServer({ name: tool, version: "1.0.0" });
  server.registerTool(
    tool,
    {
      description: spec.description,
      inputSchema: fromJsonSchema(spec.inputSchema as never) as never,
      outputSchema: fromJsonSchema(spec.outputSchema as never) as never,
    },
    (async (args: I) => {
      try {
        const out = await handler(args);
        return { content: [{ type: "text", text: JSON.stringify({ tool, ok: true }) }], structuredContent: out };
      } catch (e) {
        if (e instanceof ToolFailure) {
          const prefix = e.kind === "timeout" ? "TIMEOUT" : e.kind === "unavailable" ? "UNAVAILABLE" : "REJECTED";
          log?.({ level: "warn", msg: "tool failure", tool, kind: e.kind });
          return { isError: true, content: [{ type: "text", text: `${prefix}: ${e.message}` }] };
        }
        log?.({ level: "error", msg: "tool crashed", tool, error: e instanceof Error ? e.name : "unknown" });
        return { isError: true, content: [{ type: "text", text: "TOOL_ERROR: internal error" }] };
      }
    }) as never,
  );
  return server;
}
