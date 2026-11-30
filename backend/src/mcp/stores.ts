// Persistence behind the two WRITE tools. Each store has an in-memory implementation (unit tests, offline eval) and a
// Postgres implementation (runtime). The audit store is append-only: it exposes no update or delete operation, and the
// database additionally rejects them with triggers (migration 0002).
import type { Prisma, PrismaClient } from "@clearview/db";
import { GENESIS_HASH, computeAuditHash, type AuditRecordBody, type ChainRow } from "../lib/audit-chain.js";

export interface AppendResult {
  sequence: number;
  immutableHash: string;
}
export interface AuditStore {
  append(body: AuditRecordBody): Promise<AppendResult>;
  /** Whole chain in sequence order (verification endpoint / tests). */
  chain(): Promise<ChainRow[]>;
}

export class MemoryAuditStore implements AuditStore {
  readonly rows: ChainRow[] = [];
  async append(body: AuditRecordBody): Promise<AppendResult> {
    const prev = this.rows.at(-1)?.immutable_hash ?? GENESIS_HASH;
    const hash = computeAuditHash(prev, body);
    const sequence = this.rows.length + 1;
    this.rows.push({ ...structuredClone(body), sequence, previous_hash: prev, immutable_hash: hash });
    return { sequence, immutableHash: hash };
  }
  async chain(): Promise<ChainRow[]> {
    return this.rows;
  }
}

const ADVISORY_LOCK_KEY = 727001; // must equal the key used by audit_record_enforce_chain() in migration 0002

export class PrismaAuditStore implements AuditStore {
  constructor(private readonly db: PrismaClient) {}

  async append(b: AuditRecordBody): Promise<AppendResult> {
    return this.db.$transaction(async (tx) => {
      // serialise appenders; the chain-head trigger takes the same lock (re-entrant inside one transaction)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEY})`;
      const head = await tx.auditRecord.findFirst({ orderBy: { sequence: "desc" }, select: { immutableHash: true } });
      const previousHash = head?.immutableHash ?? GENESIS_HASH;
      const immutableHash = computeAuditHash(previousHash, b);
      const row = await tx.auditRecord.create({
        data: {
          traceId: b.trace_id, caseId: b.case_id, stepId: b.step_id, agentId: b.agent_id, contextPayloadRef: b.context_payload_ref, contextPayloadHash: b.context_payload_hash,
          decisionOutput: b.decision_output as Prisma.InputJsonValue, reasoning: b.reasoning, confidenceScore: b.confidence_score, hitlAction: b.hitl_action,
          modelVersion: b.model_version, promptVersion: b.prompt_version, mcpCalls: b.mcp_calls as Prisma.InputJsonValue, dataSources: b.data_sources as Prisma.InputJsonValue,
          fcaRuleRefs: b.fca_rule_refs as Prisma.InputJsonValue, latencyMs: b.latency_ms, retentionYears: b.retention_years, previousHash, immutableHash,
        },
        select: { sequence: true },
      });
      return { sequence: Number(row.sequence), immutableHash };
    });
  }

  async chain(): Promise<ChainRow[]> {
    const rows = await this.db.auditRecord.findMany({ orderBy: { sequence: "asc" } });
    return rows.map((r) => ({
      sequence: Number(r.sequence), trace_id: r.traceId, case_id: r.caseId, step_id: r.stepId, agent_id: r.agentId, context_payload_ref: r.contextPayloadRef, context_payload_hash: r.contextPayloadHash,
      decision_output: r.decisionOutput, reasoning: r.reasoning, confidence_score: r.confidenceScore, hitl_action: r.hitlAction, model_version: r.modelVersion, prompt_version: r.promptVersion,
      mcp_calls: r.mcpCalls, data_sources: r.dataSources, fca_rule_refs: r.fcaRuleRefs, latency_ms: r.latencyMs, retention_years: r.retentionYears, previous_hash: r.previousHash, immutable_hash: r.immutableHash,
    }));
  }
}

export interface DispatchRecord {
  dispatchId: string;
  caseId: string;
  idempotencyKey: string;
  channel: string;
  recipient: string;
  templateId: string;
  documentRef: string;
  priority: string;
  kind: "letter" | "internal_alert";
  status: "dispatched" | "failed";
  dispatchedAt: Date;
}
export interface DispatchStore {
  findByKey(key: string): Promise<DispatchRecord | null>;
  create(rec: DispatchRecord): Promise<DispatchRecord>;
}

export class MemoryDispatchStore implements DispatchStore {
  readonly records = new Map<string, DispatchRecord>();
  async findByKey(key: string): Promise<DispatchRecord | null> {
    return this.records.get(key) ?? null;
  }
  async create(rec: DispatchRecord): Promise<DispatchRecord> {
    const existing = this.records.get(rec.idempotencyKey);
    if (existing) return existing;
    this.records.set(rec.idempotencyKey, rec);
    return rec;
  }
}

export class PrismaDispatchStore implements DispatchStore {
  constructor(private readonly db: PrismaClient) {}
  private static toRec(r: { dispatchId: string; caseId: string; idempotencyKey: string; channel: string; recipient: string; templateId: string; documentRef: string; priority: string; kind: string; status: string; createdAt: Date }): DispatchRecord {
    return { ...r, kind: r.kind as DispatchRecord["kind"], status: r.status as DispatchRecord["status"], dispatchedAt: r.createdAt };
  }
  async findByKey(key: string): Promise<DispatchRecord | null> {
    const r = await this.db.dispatch.findUnique({ where: { idempotencyKey: key } });
    return r ? PrismaDispatchStore.toRec(r) : null;
  }
  async create(rec: DispatchRecord): Promise<DispatchRecord> {
    try {
      const r = await this.db.dispatch.create({
        data: { dispatchId: rec.dispatchId, caseId: rec.caseId, idempotencyKey: rec.idempotencyKey, channel: rec.channel, recipient: rec.recipient, templateId: rec.templateId, documentRef: rec.documentRef, priority: rec.priority, kind: rec.kind, status: rec.status, createdAt: rec.dispatchedAt },
      });
      return PrismaDispatchStore.toRec(r);
    } catch (e) {
      // unique violation on idempotency_key: a concurrent identical request won the race - replay its result
      const winner = await this.findByKey(rec.idempotencyKey);
      if (winner) return winner;
      throw e;
    }
  }
}
