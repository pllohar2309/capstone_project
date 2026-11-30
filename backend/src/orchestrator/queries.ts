// Read models for the Monitoring Workbench: KPIs, the filterable complaint table, case detail, step trace and audit trail.
// Read-only. All filter values are validated by the caller (zod) and passed to Prisma as parameters (no string-built SQL).
import type { Prisma, PrismaClient } from "@clearview/db";
import { CASE_STATES, hoursBetween, STEP_META, type CaseState } from "@clearview/db/domain";
import { verifyChain, type ChainVerification } from "../lib/audit-chain.js";
import { PrismaAuditStore } from "../mcp/stores.js";

const IN_FLIGHT: CaseState[] = ["intake", "triaged", "evidence_assembled", "policy_determined", "stp_gate"];

export interface CaseFilters {
  status?: CaseState;
  priority?: "P1" | "P2" | "P3";
  channel?: string;
  category?: string;
  vulnerable?: boolean;
  sentiment?: "negative" | "neutral" | "positive";
  q?: string;
  page: number;
  pageSize: number;
  sort: "case_id" | "deadline" | "sentiment" | "redress" | "priority";
  dir: "asc" | "desc";
}

/** Sentiment 0 = most negative, 100 = most positive (spec assumption 3). */
const SENTIMENT_BANDS = { negative: { lt: 40 }, neutral: { gte: 40, lt: 65 }, positive: { gte: 65 } } as const;

export class Queries {
  constructor(private readonly db: PrismaClient, private readonly clock: () => Date = () => new Date()) {}

  async kpis() {
    const now = this.clock();
    const rows = await this.db.case.findMany({
      select: { caseId: true, caseState: true, slaTier: true, redressPence: true, stpDecision: true, fcaDeadlineAt: true, duplicateOf: true, pipelineLatencyMs: true, legalThreat: true },
    });
    const tickets = await this.db.hitlTicket.findMany({ where: { status: { in: ["open", "breached"] } }, select: { caseId: true, status: true, dueAt: true } });
    const byCase = new Map(tickets.map((t) => [t.caseId, t]));
    const active = rows.filter((r) => r.caseState !== "closed");
    const processed = rows.filter((r) => r.stpDecision !== null);
    const stp = processed.filter((r) => (r.stpDecision as { stp_decision?: string }).stp_decision === "stp_dispatch" && r.caseState === "closed");
    const redressed = rows.filter((r) => (r.redressPence ?? 0) > 0);
    const twoHours = 2 * 3_600_000;
    const p1Risk = active.filter((r) => {
      if (r.slaTier !== "P1") return false;
      const t = byCase.get(r.caseId);
      return r.caseState === "on_hold" || (t ? t.status === "breached" || t.dueAt.getTime() - now.getTime() < twoHours : false);
    }).length;
    const lat = rows.map((r) => r.pipelineLatencyMs).filter((n): n is number => typeof n === "number").sort((a, b) => a - b);
    const byState = Object.fromEntries(CASE_STATES.map((s) => [s, rows.filter((r) => r.caseState === s).length]));
    return {
      generatedAt: now.toISOString(),
      totalActiveCases: active.length,
      inFlightPipeline: rows.filter((r) => IN_FLIGHT.includes(r.caseState as CaseState)).length,
      p1BreachRisk: p1Risk,
      avgRedressPence: redressed.length ? Math.round(redressed.reduce((a, r) => a + (r.redressPence ?? 0), 0) / redressed.length) : 0,
      stpRatePct: processed.length ? Math.round((stp.length / processed.length) * 1000) / 10 : 0,
      hitlQueueDepth: tickets.filter((t) => t.status === "open").length,
      deadlineAtRisk: active.filter((r) => hoursBetween(now, r.fcaDeadlineAt) < 48).length,
      totals: { cases: rows.length, processed: processed.length, stpDispatched: stp.length, duplicates: rows.filter((r) => r.duplicateOf).length, legalThreat: rows.filter((r) => r.legalThreat).length },
      p95PipelineMs: lat.length ? (lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] as number) : 0,
      byState,
    };
  }

  async list(f: CaseFilters) {
    const where: Prisma.CaseWhereInput = {
      ...(f.status ? { caseState: f.status } : {}),
      ...(f.priority ? { slaTier: f.priority } : {}),
      ...(f.channel ? { channel: f.channel } : {}),
      ...(f.category ? { issueCategory: f.category } : {}),
      ...(f.sentiment ? { sentimentScore: SENTIMENT_BANDS[f.sentiment] } : {}),
      ...(f.vulnerable === true ? { NOT: { vulnerabilityFlags: { equals: [] } } } : f.vulnerable === false ? { vulnerabilityFlags: { equals: [] } } : {}),
      ...(f.q
        ? { OR: [{ caseId: { contains: f.q, mode: "insensitive" } }, { rawComplaintText: { contains: f.q, mode: "insensitive" } }, { customer: { displayName: { contains: f.q, mode: "insensitive" } } }] }
        : {}),
    };
    const orderBy: Prisma.CaseOrderByWithRelationInput =
      f.sort === "deadline" ? { fcaDeadlineAt: f.dir } : f.sort === "sentiment" ? { sentimentScore: f.dir } : f.sort === "redress" ? { redressPence: f.dir } : f.sort === "priority" ? { slaTier: f.dir } : { caseId: f.dir };
    const [total, rows] = await Promise.all([
      this.db.case.count({ where }),
      this.db.case.findMany({
        where, orderBy: [orderBy, { caseId: "asc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize,
        select: {
          caseId: true, channel: true, issueCategory: true, slaTier: true, sentimentScore: true, caseState: true, vulnerabilityFlags: true, legalThreat: true, redressPence: true,
          aggregateConfidence: true, fcaDeadlineAt: true, routingDecision: true, receivedAt: true, holdReason: true, stpDecision: true, customer: { select: { displayName: true } },
        },
      }),
    ]);
    const now = this.clock();
    return {
      total, page: f.page, pageSize: f.pageSize,
      items: rows.map((r) => ({
        caseId: r.caseId, customerName: r.customer.displayName, channel: r.channel, category: r.issueCategory, priority: r.slaTier, sentiment: r.sentimentScore, state: r.caseState, holdReason: r.holdReason,
        vulnerable: (r.vulnerabilityFlags as unknown[]).length > 0, legalThreat: r.legalThreat, redressPence: r.redressPence, confidence: r.aggregateConfidence,
        hoursToDeadline: Math.round(hoursBetween(now, r.fcaDeadlineAt) * 10) / 10, deadlineAt: r.fcaDeadlineAt.toISOString(), receivedAt: r.receivedAt.toISOString(), route: r.routingDecision,
        stpDecision: (r.stpDecision as { stp_decision?: string } | null)?.stp_decision ?? null,
      })),
    };
  }

  async detail(caseId: string) {
    const c = await this.db.case.findUnique({
      where: { caseId },
      include: { customer: { select: { customerId: true, displayName: true, preferredChannel: true, tier: true } }, tickets: { orderBy: { createdAt: "desc" } }, reviews: { orderBy: { createdAt: "asc" } }, dispatches: { orderBy: { createdAt: "asc" } } },
    });
    if (!c) return null;
    const now = this.clock();
    const { rawComplaintText, ...rest } = c;
    const { customer, tickets, reviews, dispatches, ...core } = rest;
    const openTicket = tickets.find((t) => t.status === "open" || t.status === "breached") ?? null;
    return {
      ...core, rawComplaintText, customer,
      hoursToDeadline: Math.round(hoursBetween(now, c.fcaDeadlineAt) * 10) / 10,
      ticket: openTicket ? { ...openTicket, dueAt: openTicket.dueAt.toISOString() } : null,
      reviews, dispatches: dispatches.map((d) => ({ dispatchId: d.dispatchId, kind: d.kind, channel: d.channel, templateId: d.templateId, status: d.status, at: d.createdAt.toISOString() })),
    };
  }

  /** ATS1..ATS14 trace for the Agent Execution Monitor: the latest run, with every step present (pending if not reached). */
  async steps(caseId: string) {
    const last = await this.db.stepRun.findFirst({ where: { caseId }, orderBy: { runNo: "desc" }, select: { runNo: true } });
    const runs = await this.db.stepRun.findMany({ where: { caseId, runNo: last?.runNo ?? 1 }, orderBy: { id: "asc" } });
    const byStep = new Map(runs.map((r) => [r.stepId, r]));
    return {
      runNo: last?.runNo ?? 0,
      steps: (Object.keys(STEP_META) as (keyof typeof STEP_META)[]).map((id) => {
        const meta = STEP_META[id];
        const r = byStep.get(id);
        return {
          stepId: id, name: meta.name, agent: meta.agent, zone: meta.zone, kind: meta.engine && !meta.ai ? "ENG1" : "LLM", status: r?.status ?? "pending", latencyMs: r?.latencyMs ?? null, confidence: r?.confidence ?? null,
          hardStops: (r?.hardStops as Record<string, boolean> | null) ?? null, summary: r?.summary ?? "", mcpCalls: (r?.mcpCalls as unknown[]) ?? [],
        };
      }),
    };
  }

  async audit(caseId: string) {
    const rows = await this.db.auditRecord.findMany({ where: { caseId }, orderBy: { sequence: "asc" } });
    return rows.map((r) => ({
      traceId: r.traceId, sequence: Number(r.sequence), stepId: r.stepId, agentId: r.agentId, reasoning: r.reasoning, confidence: r.confidenceScore, hitlAction: r.hitlAction, decision: r.decisionOutput,
      mcpCalls: r.mcpCalls, dataSources: r.dataSources, fcaRuleRefs: r.fcaRuleRefs, modelVersion: r.modelVersion, promptVersion: r.promptVersion, latencyMs: r.latencyMs,
      previousHash: r.previousHash, immutableHash: r.immutableHash, createdAt: r.createdAt.toISOString(),
    }));
  }

  /** AC-7.2: recomputes the whole chain from the stored rows; any edited or deleted record is detected. */
  async verifyAudit(): Promise<ChainVerification> {
    return verifyChain(await new PrismaAuditStore(this.db).chain());
  }

  async tickets(status: "open" | "breached" | "all" = "open") {
    const rows = await this.db.hitlTicket.findMany({
      where: status === "all" ? {} : { status },
      orderBy: { dueAt: "asc" },
      take: 200,
      include: { case: { select: { slaTier: true, issueCategory: true, redressPence: true, caseState: true } } },
    });
    const now = this.clock();
    return rows.map((t) => ({
      ticketId: t.ticketId, caseId: t.caseId, kind: t.kind, reasons: t.reasons, requiredRoles: t.requiredRoles, status: t.status, tier: t.tier, dueAt: t.dueAt.toISOString(),
      minutesRemaining: Math.round((t.dueAt.getTime() - now.getTime()) / 60_000), priority: t.case.slaTier, category: t.case.issueCategory, redressPence: t.case.redressPence, caseState: t.case.caseState,
    }));
  }

  async mcpStats() {
    const rows = await this.db.mcpCallLog.groupBy({ by: ["tool", "status"], _count: { _all: true }, _avg: { latencyMs: true } });
    return rows.map((r) => ({ tool: r.tool, status: r.status, calls: r._count._all, avgLatencyMs: Math.round(r._avg.latencyMs ?? 0) }));
  }
}
