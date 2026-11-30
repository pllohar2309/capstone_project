// Plumbing shared by all four agents: step trace shape and the "model call that must satisfy its contract" wrapper.
import type { StepId } from "@clearview/db/domain";
import { validate } from "../lib/schemas.js";
import type { ToolCallRecord } from "../mcp/gateway.js";

export type Log = (event: Record<string, unknown>) => void;

export interface StepResult {
  stepId: StepId;
  status: "completed" | "paused" | "skipped";
  latencyMs: number;
  confidence: number;
  summary: string;
  /** Decision + reasoning, persisted to the hash-chained audit trail by the orchestrator (TOL4). */
  decision: Record<string, unknown>;
  hardStops?: Record<string, boolean>;
  /** MCP tool calls made by this step (also logged per call by the gateway). */
  mcpCalls?: ToolCallRecord[];
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;
export const nowMs = (): number => performance.now();
export const elapsedMs = (startedAt: number): number => Math.max(1, Math.round(nowMs() - startedAt));

/**
 * Runs a model call and checks it against its JSON Schema contract (plus an optional semantic `check`).
 * On provider error or contract violation the deterministic fallback provider is used, and the event is logged.
 */
export async function resilient<T>(o: {
  label: string;
  schema: string;
  def: string;
  provider: string;
  log?: Log;
  primary: () => Promise<T>;
  fallback: () => Promise<T>;
  check?: (value: T) => void;
}): Promise<{ value: T; usedFallback: boolean }> {
  try {
    const value = await o.primary();
    validate(o.schema, o.def, value);
    o.check?.(value);
    return { value, usedFallback: false };
  } catch (e) {
    o.log?.({ level: "warn", msg: "model output rejected; using deterministic fallback", step: o.label, provider: o.provider, error: e instanceof Error ? e.name : "unknown" });
    return { value: await o.fallback(), usedFallback: true };
  }
}
