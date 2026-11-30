// TOL4 audit-logger (WRITE, append-only). Hash-chained, tamper-evident audit trail:
//   immutable_hash = SHA-256(previous_hash || canonical_json(record)); the DB rejects UPDATE/DELETE/TRUNCATE (WORM).
// BR-04: callers must treat a failed write as "do not dispatch". The MockFault AUDIT/fail_at_ATS14 injection makes the
// ATS14 write fail so that rule can be demonstrated and tested.
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import type { AuditRecordBody } from "../lib/audit-chain.js";
import { maskText } from "../lib/mask.js";
import type { AuditStore } from "./stores.js";
import { ToolFailure, createToolServer } from "./tool-server.js";

export interface AuditInput {
  case_id: string;
  step_id: string;
  agent_id: string;
  context_payload_ref?: string;
  context_payload_hash?: string;
  decision_output: Record<string, unknown>;
  reasoning?: string;
  confidence_score: number;
  hitl_action?: string;
  model_version?: string;
  prompt_version?: string;
  mcp_calls?: Record<string, unknown>[];
  data_sources?: string[];
  fca_rule_refs?: string[];
  latency_ms?: number;
  retention_years?: 6 | 10;
}
export interface AuditOutput extends Record<string, unknown> {
  trace_id: string;
  write_status: "written";
  immutable_hash: string;
  sequence: number;
}

export interface AuditLoggerDeps {
  store: AuditStore;
  /** Mock fault lookup for a case (AUDIT/fail_at_ATS14). Undefined in production. */
  faultMode?: (caseId: string) => Promise<string | undefined>;
  log?: (e: Record<string, unknown>) => void;
}

export function createAuditHandler(deps: AuditLoggerDeps): (input: AuditInput) => Promise<AuditOutput> {
  return async (input) => {
    const fault = await deps.faultMode?.(input.case_id);
    if (fault === "fail_at_ATS14" && input.step_id === "ATS14") throw new ToolFailure("unavailable", "audit store unavailable");
    const body: AuditRecordBody = {
      trace_id: `TRC-${randomUUID()}`,
      case_id: input.case_id,
      step_id: input.step_id,
      agent_id: input.agent_id,
      context_payload_ref: input.context_payload_ref ?? null,
      context_payload_hash: input.context_payload_hash ?? null,
      decision_output: input.decision_output,
      reasoning: maskText(input.reasoning ?? "").slice(0, 4000),
      confidence_score: input.confidence_score,
      hitl_action: input.hitl_action ?? null,
      model_version: input.model_version ?? null,
      prompt_version: input.prompt_version ?? null,
      mcp_calls: input.mcp_calls ?? [],
      data_sources: input.data_sources ?? [],
      fca_rule_refs: input.fca_rule_refs ?? [],
      latency_ms: input.latency_ms ?? null,
      retention_years: input.retention_years ?? 6,
    };
    try {
      const { sequence, immutableHash } = await deps.store.append(body);
      return { trace_id: body.trace_id, write_status: "written", immutable_hash: immutableHash, sequence };
    } catch {
      deps.log?.({ level: "error", msg: "audit append failed", case_id: input.case_id, step_id: input.step_id });
      throw new ToolFailure("unavailable", "audit write failed");
    }
  };
}

export function createAuditLoggerServer(deps: AuditLoggerDeps): McpServer {
  return createToolServer<AuditInput, AuditOutput>("audit-logger", createAuditHandler(deps), deps.log);
}
