// Tamper-evident audit chain (DPS6, AC-7.x): immutable_hash = SHA-256(previous_hash || canonical_json(record)).
// created_at and the DB sequence are deliberately NOT hashed: they are assigned by the database at insert time. Order is
// guaranteed by previous_hash linkage, which the database also enforces with a trigger (migration 0002).
import { createHash } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);

export interface AuditRecordBody {
  trace_id: string;
  case_id: string;
  step_id: string;
  agent_id: string;
  context_payload_ref: string | null;
  context_payload_hash: string | null;
  decision_output: unknown;
  reasoning: string;
  confidence_score: number;
  hitl_action: string | null;
  model_version: string | null;
  prompt_version: string | null;
  mcp_calls: unknown;
  data_sources: unknown;
  fca_rule_refs: unknown;
  latency_ms: number | null;
  retention_years: number;
}

/** JSON with recursively sorted keys; undefined is dropped. Stable across Postgres jsonb key re-ordering. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export const computeAuditHash = (previousHash: string, record: AuditRecordBody): string => sha256(previousHash + canonicalJson(record));

export interface ChainRow extends AuditRecordBody {
  sequence: number;
  previous_hash: string;
  immutable_hash: string;
}

export interface ChainVerification {
  valid: boolean;
  checked: number;
  /** First row at which the chain no longer verifies. */
  brokenAt?: { sequence: number; trace_id: string; reason: "previous_hash_mismatch" | "hash_mismatch" };
}

/** Rows must be ordered by sequence ascending. */
export function verifyChain(rows: ChainRow[]): ChainVerification {
  let prev = GENESIS_HASH;
  for (const r of rows) {
    if (r.previous_hash !== prev) return { valid: false, checked: r.sequence, brokenAt: { sequence: r.sequence, trace_id: r.trace_id, reason: "previous_hash_mismatch" } };
    const { sequence: _s, previous_hash: _p, immutable_hash: _h, ...body } = r;
    if (computeAuditHash(prev, body) !== r.immutable_hash) return { valid: false, checked: r.sequence, brokenAt: { sequence: r.sequence, trace_id: r.trace_id, reason: "hash_mismatch" } };
    prev = r.immutable_hash;
  }
  return { valid: true, checked: rows.length };
}
