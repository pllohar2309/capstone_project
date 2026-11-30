// Loads the frozen MCP tool contracts (specs/COMPLAINTS-01/contracts/tools/mcp-tools.json) - the single source of tool schemas.
import { readFileSync } from "node:fs";
import path from "node:path";
import { contractsDir } from "../lib/schemas.js";

export const TOOL_NAMES = ["secure-query-executor", "context-broker-hybrid-query", "notification-service", "audit-logger"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolSpec {
  name: ToolName;
  ref: "TOL1" | "TOL2" | "TOL3" | "TOL4";
  classification: "read-only" | "write";
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

let cache: Map<ToolName, ToolSpec> | undefined;

export function toolSpec(name: ToolName): ToolSpec {
  if (!cache) {
    const file = path.join(contractsDir(), "tools", "mcp-tools.json");
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { tools: ToolSpec[] };
    cache = new Map(parsed.tools.map((t) => [t.name, t]));
  }
  const spec = cache.get(name);
  if (!spec) throw new Error(`tool ${name} missing from mcp-tools.json`);
  return spec;
}
