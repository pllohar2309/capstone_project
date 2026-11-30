// Persisting orchestrator + human-in-the-loop actions. Everything that changes a case goes through here so that the rules
// live in one place and are enforced server-side:
//   BR-04  every state-changing action writes an audit record (TOL4) BEFORE the change; if that write fails nothing changes
//   BR-08  an approval above the reviewer's ceiling auto-escalates one tier; overrides need a justification
//   AC-6.7 approve is blocked while a vulnerability marker is still `pending`
//   AC-6.8 a review SLA breach moves the case to on_hold and escalates (sweepSla)
import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@clearview/db";
import { addBusinessDays, type CaseState, type IssueCategory, type MarkerId, type Role } from "@clearview/db/domain";
import type { Log } from "../agents/common.js";
import { checkClauses, customerRationale, plainText, renderLetter, sanitiseLetterHtml } from "../agents/draft/letter.js";
import type { ResolutionLetter } from "../agents/draft/types.js";
import type { OpenCaseRef } from "../agents/triage/types.js";
import { approverFor, canActOnTicket, decideApproval, MARKER_REVIEW_ROLES, nextRole, OPERATE_ROLES, OVERRIDE_ROLES, type ApprovalContext } from "../auth/rbac.js";
import type { Session } from "../auth/session.js";
import { approvalTierFor } from "../engine/redress.js";
import { maskText } from "../lib/mask.js";
import type { AuditInput, AuditOutput } from "../mcp/audit-logger.js";
import type { NotifyInput, NotifyOutput } from "../mcp/notification-service.js";
import { runPipeline, type PipelineOutcome } from "./pipeline.js";
import type { Runtime } from "./runtime.js";

export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: Record<string, unknown>) {
    super(code);
    this.name = "ServiceError";
  }
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
const json = (v: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull => (v === null || v === undefined ? Prisma.JsonNull : (v as Prisma.InputJsonValue));
const ACTIONABLE: CaseState[] = ["in_hitl_review", "escalated"];
const BREACH_RESUME_HOURS = 4;

export interface RunSummary {
  caseId: string;
  state: CaseState;
  holdReason?: string;
  stpDecision?: string;
  hitlReasons: string[];
  redressPence: number;
  runNo: number;
  latencyMs: number;
}

export interface BatchJob {
  id: string;
  status: "running" | "completed" | "failed";
  total: number;
  done: number;
  failed: number;
  startedAt: string;
  finishedAt?: string;
}

interface FlagJson {
  marker_id: MarkerId;
  reviewer_status: "pending" | "confirmed" | "rejected" | "modified";
  [k: string]: unknown;
}
interface LetterJson extends ResolutionLetter {
  edited_by?: string;
}

export class CaseService {
  private readonly running = new Set<string>();
  private job: BatchJob | undefined;

  constructor(private readonly db: PrismaClient, private readonly rt: Runtime, private readonly log: Log, private readonly clock: () => Date = () => new Date()) {}

  // ------------------------------------------------------------------------------------------------------------------------------
  // audit helper
  // ------------------------------------------------------------------------------------------------------------------------------
  private async audit(caseId: string, actor: Session | null, action: string, detail: Record<string, unknown>, reasoning: string): Promise<boolean> {
    const body: AuditInput = {
      case_id: caseId,
      step_id: actor ? "HITL" : "SYSTEM",
      agent_id: actor ? "REVIEWER" : "SYSTEM",
      decision_output: { actor: actor ? { user_id: actor.userId, role: actor.role } : "system", action, ...detail },
      reasoning: maskText(reasoning).slice(0, 3900),
      confidence_score: 1,
      hitl_action: action,
      model_version: "n/a",
      prompt_version: "n/a",
      context_payload_hash: sha256(JSON.stringify(detail)),
    };
    const res = await this.rt.gateway.call<AuditOutput>("audit-logger", body as unknown as Record<string, unknown>, { caseId });
    if (!res.ok) this.log({ level: "error", msg: "audit write failed for review action", case_id: caseId, action });
    return res.ok;
  }

  private async mustAudit(caseId: string, actor: Session | null, action: string, detail: Record<string, unknown>, reasoning: string): Promise<void> {
    if (!(await this.audit(caseId, actor, action, detail, reasoning))) throw new ServiceError(503, "audit_unavailable");
  }

  // ------------------------------------------------------------------------------------------------------------------------------
  // pipeline
  // ------------------------------------------------------------------------------------------------------------------------------
  async runCase(caseId: string, opts: { reviewerHint?: { issueCategory?: IssueCategory; note?: string } } = {}): Promise<RunSummary> {
    if (this.running.has(caseId)) throw new ServiceError(409, "case_busy");
    this.running.add(caseId);
    try {
      return await this.runCaseLocked(caseId, opts);
    } finally {
      this.running.delete(caseId);
    }
  }

  private async runCaseLocked(caseId: string, opts: { reviewerHint?: { issueCategory?: IssueCategory; note?: string } }): Promise<RunSummary> {
    const row = await this.db.case.findUnique({ where: { caseId }, include: { customer: true } });
    if (!row) throw new ServiceError(404, "not_found");
    const runNo = row.runCount + 1;
    const now = this.clock();
    const t0 = performance.now();
    const others = await this.db.case.findMany({
      where: { customerId: row.customerId, NOT: { caseId }, issueCategory: { not: null } },
      select: { caseId: true, customerId: true, accountIds: true, issueCategory: true, receivedAt: true },
    });
    const openCases: OpenCaseRef[] = others.map((o) => ({ ...o, accountIds: o.accountIds as string[], issueCategory: o.issueCategory as IssueCategory }));
    await this.db.case.update({
      where: { caseId },
      data: { caseState: "intake", runCount: runNo, pipelineStartedAt: now, holdReason: null, closedAt: null },
    });

    let outcome: PipelineOutcome;
    try {
      outcome = await runPipeline(
        {
          case: { caseId, customerId: row.customerId, channel: row.channel as never, rawComplaintText: row.rawComplaintText, receivedAt: row.receivedAt, fcaDeadlineAt: row.fcaDeadlineAt, accountIds: row.accountIds as string[], asOf: runNo === 1 ? row.createdAt : now },
          customer: { displayName: row.customer.displayName, preferredChannel: row.customer.preferredChannel as never, tier: row.customer.tier as never, kycFlags: row.customer.kycFlags as MarkerId[] },
          openCases, runNo, now, ...(opts.reviewerHint ? { reviewerHint: opts.reviewerHint } : {}),
        },
        {
          gateway: this.rt.gateway, models: this.rt.models, log: this.log,
          onState: async (state) => { await this.db.case.update({ where: { caseId }, data: { caseState: state } }); },
        },
      );
    } catch (e) {
      this.log({ level: "error", msg: "pipeline crashed", case_id: caseId, error: e instanceof Error ? e.name : "unknown" });
      await this.db.case.update({ where: { caseId }, data: { caseState: "on_hold", holdReason: "pipeline_error", pipelineEndedAt: this.clock() } });
      return { caseId, state: "on_hold", holdReason: "pipeline_error", hitlReasons: [], redressPence: 0, runNo, latencyMs: Math.round(performance.now() - t0) };
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    await this.persistOutcome(caseId, runNo, outcome, latencyMs);
    this.log({ level: "info", msg: "case processed", case_id: caseId, run_no: runNo, state: outcome.finalState, stp: outcome.stpDecision?.stp_decision ?? null, latency_ms: latencyMs });
    return {
      caseId, state: outcome.finalState, ...(outcome.holdReason ? { holdReason: outcome.holdReason } : {}), ...(outcome.stpDecision ? { stpDecision: outcome.stpDecision.stp_decision } : {}),
      hitlReasons: outcome.hitlReasons, redressPence: outcome.redressPence, runNo, latencyMs,
    };
  }

  private async persistOutcome(caseId: string, runNo: number, o: PipelineOutcome, latencyMs: number): Promise<void> {
    const tri = o.triage.output;
    const ev = o.evidence?.output;
    const pol = o.policy?.output;
    const letter = o.draft?.output.resolution_letter ?? null;
    const prior = await this.db.case.findUnique({ where: { caseId }, select: { letterVersion: true } });
    const letterVersion = letter ? (prior?.letterVersion ?? 0) + 1 : 0;
    const now = this.clock();
    const ticket = o.draft?.output.hitl_ticket;
    await this.db.$transaction([
      this.db.case.update({
        where: { caseId },
        data: {
          caseState: o.finalState, holdReason: o.holdReason ?? null, issueCategory: tri.issue_category, secondaryCategory: tri.secondary_category, categoryConfidence: tri.category_confidence,
          sentimentScore: tri.sentiment_score, slaTier: tri.sla_tier, routingDecision: tri.routing_decision, vulnerabilityFlags: tri.vulnerability_flags as unknown as Prisma.InputJsonValue,
          mandatoryPause: tri.mandatory_pause, legalThreat: tri.legal_threat, injectionSuspected: tri.injection_suspected, duplicateOf: tri.duplicate_of,
          triageHandshake: json(tri.triage_handshake), evidencePackage: json(ev?.evidence_package), evidenceHandshake: json(ev?.evidence_handshake),
          liability: json(pol?.liability_determination), redress: json(pol?.redress_calculation), policyHandshake: json(pol?.policy_handshake), policyEscalation: pol?.escalation_reason ?? null,
          stpDecision: json(o.stpDecision), aggregateConfidence: o.aggregateConfidence, hardStopFlags: json(o.stpDecision?.hard_stop_flags), redressPence: o.redressPence, approvalTier: o.approvalTier,
          letter: json(letter ? { ...letter, version: letterVersion } : null), letterVersion, pipelineEndedAt: now, pipelineLatencyMs: latencyMs, closedAt: o.finalState === "closed" ? now : null,
        },
      }),
      this.db.stepRun.createMany({
        data: o.steps.map((s) => ({
          caseId, runNo, stepId: s.stepId, agentId: s.agentId, status: s.status, zone: s.zone, latencyMs: s.latencyMs, confidence: s.confidence,
          hardStops: json(s.hardStops), summary: s.summary.slice(0, 1000), mcpCalls: (s.mcpCalls ?? []) as unknown as Prisma.InputJsonValue,
        })),
      }),
      ...(ticket
        ? [this.db.hitlTicket.create({ data: { ticketId: ticket.ticket_id, caseId, kind: ticket.kind, reasons: ticket.reasons, requiredRoles: ticket.required_roles, dueAt: new Date(ticket.due_at) } })]
        : []),
    ]);
  }

  /** Runs every case still in `intake`, in id order (the duplicate check needs earlier cases to be triaged first). */
  startBatch(caseIds?: string[]): BatchJob {
    if (this.job?.status === "running") throw new ServiceError(409, "batch_already_running");
    const job: BatchJob = { id: randomUUID(), status: "running", total: 0, done: 0, failed: 0, startedAt: this.clock().toISOString() };
    this.job = job;
    void (async () => {
      try {
        const ids = caseIds ?? (await this.db.case.findMany({ where: { caseState: "intake", runCount: 0 }, select: { caseId: true }, orderBy: { caseId: "asc" } })).map((c) => c.caseId);
        job.total = ids.length;
        for (const id of [...ids].sort()) {
          try { await this.runCase(id); } catch { job.failed += 1; }
          job.done += 1;
        }
        job.status = "completed";
      } catch (e) {
        this.log({ level: "error", msg: "batch failed", error: e instanceof Error ? e.name : "unknown" });
        job.status = "failed";
      } finally {
        job.finishedAt = this.clock().toISOString();
      }
    })();
    return job;
  }
  getJob(id: string): BatchJob | undefined {
    return this.job?.id === id ? this.job : undefined;
  }

  /** ATS1: ingest a new complaint from a channel, then run it. */
  async intake(input: { customerId: string; channel: string; text: string }, actor: Session): Promise<RunSummary> {
    const customer = await this.db.customer.findUnique({ where: { customerId: input.customerId } });
    if (!customer) throw new ServiceError(404, "customer_not_found");
    const now = this.clock();
    let caseId = "";
    for (let attempt = 0; attempt < 5 && !caseId; attempt += 1) {
      const last = await this.db.case.findFirst({ orderBy: { caseId: "desc" }, select: { caseId: true } });
      const next = `CMP-${String(Number((last?.caseId ?? "CMP-000000").slice(4)) + 1).padStart(6, "0")}`;
      const accounts = (await this.db.case.findFirst({ where: { customerId: input.customerId }, select: { accountIds: true }, orderBy: { caseId: "desc" } }))?.accountIds ?? [];
      try {
        await this.db.case.create({
          data: {
            caseId: next, customerId: input.customerId, channel: input.channel, rawComplaintText: input.text, receivedAt: now, fcaDeadlineAt: addBusinessDays(now, 3),
            deadlineType: "SRC_DISP_1_4", accountIds: accounts as Prisma.InputJsonValue, createdAt: now,
          },
        });
        caseId = next;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
      }
    }
    if (!caseId) throw new ServiceError(503, "intake_unavailable");
    await this.audit(caseId, actor, "complaint_ingested", { channel: input.channel }, `Complaint ingested via ${input.channel}`);
    return this.runCase(caseId);
  }

  // ------------------------------------------------------------------------------------------------------------------------------
  // review actions
  // ------------------------------------------------------------------------------------------------------------------------------
  private async loadActionable(caseId: string, actor: Session) {
    const row = await this.db.case.findUnique({ where: { caseId }, include: { customer: true } });
    if (!row) throw new ServiceError(404, "not_found");
    if (!ACTIONABLE.includes(row.caseState as CaseState)) throw new ServiceError(409, "invalid_state", { state: row.caseState });
    const ticket = await this.db.hitlTicket.findFirst({ where: { caseId, status: "open" }, orderBy: { createdAt: "desc" } });
    if (!ticket) throw new ServiceError(409, "no_open_ticket");
    if (!canActOnTicket(actor.role, ticket.requiredRoles as string[])) throw new ServiceError(403, "role_not_permitted", { required: ticket.requiredRoles });
    return { row, ticket };
  }

  private async record(caseId: string, actor: Session, action: string, justification: string | null, payload: Record<string, unknown>): Promise<void> {
    await this.db.reviewAction.create({ data: { caseId, reviewerId: actor.userId, reviewerRole: actor.role, action, justification, payload: payload as Prisma.InputJsonValue } });
  }

  private approvalContext(row: { redressPence: number | null; legalThreat: boolean; stpDecision: unknown }): ApprovalContext {
    const reasons = ((row.stpDecision as { hitl_reasons?: string[] } | null)?.hitl_reasons ?? []) as string[];
    return { redressPence: row.redressPence ?? 0, legalThreat: row.legalThreat, deadlineUnder48h: reasons.includes("fca_deadline_under_48h") };
  }

  async reviewMarker(caseId: string, markerId: string, actor: Session, body: { status: "confirmed" | "rejected" | "modified"; note?: string }): Promise<{ markers: FlagJson[] }> {
    if (!MARKER_REVIEW_ROLES.includes(actor.role)) throw new ServiceError(403, "role_not_permitted");
    const { row } = await this.loadActionable(caseId, actor);
    const flags = (row.vulnerabilityFlags as unknown as FlagJson[]).map((f) => ({ ...f }));
    const f = flags.find((x) => x.marker_id === markerId);
    if (!f) throw new ServiceError(404, "marker_not_found");
    await this.mustAudit(caseId, actor, `marker_${body.status}`, { marker_id: markerId, status: body.status }, `Marker ${markerId} ${body.status}. ${body.note ?? ""}`);
    f.reviewer_status = body.status;
    f.reviewed_by = actor.userId;
    f.reviewed_at = this.clock().toISOString();
    if (body.note) f.review_note = maskText(body.note);
    await this.db.case.update({ where: { caseId }, data: { vulnerabilityFlags: flags as unknown as Prisma.InputJsonValue } });
    await this.record(caseId, actor, "marker_review", body.note ?? null, { marker_id: markerId, status: body.status });
    return { markers: flags };
  }

  async editLetter(caseId: string, actor: Session, html: string): Promise<{ letter: LetterJson; missing: string[] }> {
    const { row } = await this.loadActionable(caseId, actor);
    const cur = row.letter as unknown as LetterJson | null;
    if (!cur) throw new ServiceError(409, "no_letter");
    const body = sanitiseLetterHtml(html);
    if (plainText(body).length < 40) throw new ServiceError(400, "letter_too_short");
    const redressPence = row.redressPence ?? 0;
    const outcome = (row.liability as { outcome?: "upheld" | "not_upheld" } | null)?.outcome ?? "not_upheld";
    const check = checkClauses(body, { template: cur.template_id, outcome, redressPence });
    await this.mustAudit(caseId, actor, "edit_letter", { version: cur.version + 1, clauses_present: check.present, missing: check.missing, body_sha256: sha256(body) }, `Letter edited to v${cur.version + 1}; mandatory clauses ${check.present ? "present" : `missing: ${check.missing.join(", ")}`}`);
    const next: LetterJson = { ...cur, body, version: cur.version + 1, mandatory_clauses_present: check.present, edited_by: actor.userId };
    if (check.present) delete next.missing_clauses;
    else next.missing_clauses = check.missing;
    await this.db.case.update({ where: { caseId }, data: { letter: next as unknown as Prisma.InputJsonValue, letterVersion: next.version } });
    await this.record(caseId, actor, "edit_letter", null, { version: next.version, clauses_present: check.present });
    return { letter: next, missing: check.missing };
  }

  async overrideRedress(caseId: string, actor: Session, body: { amountPence: number; justification: string }): Promise<{ redressPence: number; approvalTier: string; escalatedTo: Role | null; letter: LetterJson | null }> {
    if (!OVERRIDE_ROLES.includes(actor.role)) throw new ServiceError(403, "role_not_permitted");
    const { row, ticket } = await this.loadActionable(caseId, actor);
    const det = row.liability as { outcome: "upheld" | "not_upheld"; uphold_scope: "full" | "partial" | "none"; disp_citations: string[] } | null;
    if (!det || det.outcome !== "upheld") throw new ServiceError(409, "no_redress_applicable");
    const before = row.redressPence ?? 0;
    const after = body.amountPence;
    const { tier, exceeds } = approvalTierFor(after);
    const ctx = { ...this.approvalContext(row), redressPence: after };
    const decision = decideApproval(actor.role, ctx);
    const escalatedTo = !decision.ok && decision.code === "CEILING_EXCEEDED" ? decision.escalateTo : null;
    await this.mustAudit(caseId, actor, "override_redress", { from_pence: before, to_pence: after, approval_tier: tier, escalated_to: escalatedTo, justification: maskText(body.justification) }, `Redress overridden ${before} -> ${after} pence. ${body.justification}`);

    // the letter must state the new figure exactly: regenerate it from the template (a prior manual edit is superseded)
    const cur = row.letter as unknown as LetterJson | null;
    let letter: LetterJson | null = null;
    if (cur && row.issueCategory) {
      const html = renderLetter({
        template: cur.template_id, displayName: row.customer.displayName, caseId, category: row.issueCategory as IssueCategory, outcome: det.outcome, scope: det.uphold_scope, redressPence: after,
        dispCitations: det.disp_citations, vulnerable: (row.vulnerabilityFlags as unknown[]).length > 0, rationale: customerRationale({ outcome: det.outcome, category: row.issueCategory as IssueCategory }),
      });
      const check = checkClauses(html, { template: cur.template_id, outcome: det.outcome, redressPence: after });
      letter = { ...cur, body: html, version: cur.version + 1, mandatory_clauses_present: check.present };
      delete letter.missing_clauses;
    }
    const roles = new Set<string>(ticket.requiredRoles as string[]);
    roles.add(approverFor(ctx));
    if (escalatedTo) roles.add(escalatedTo);
    const prevRedress = (row.redress as Record<string, unknown> | null) ?? {};
    await this.db.$transaction([
      this.db.case.update({
        where: { caseId },
        data: {
          redressPence: after, approvalTier: tier, letter: json(letter), letterVersion: letter?.version ?? row.letterVersion,
          redress: { ...prevRedress, redress_amount: after / 100, approval_tier: tier, exceeds_delegated_authority: exceeds, override: { by: actor.userId, from_pence: before, justification: maskText(body.justification) } } as Prisma.InputJsonValue,
          hardStopFlags: { ...((row.hardStopFlags as Record<string, boolean> | null) ?? {}), redress_over_150: after > 15000 },
        },
      }),
      this.db.hitlTicket.update({ where: { ticketId: ticket.ticketId }, data: { requiredRoles: [...roles], tier: escalatedTo ? ticket.tier + 1 : ticket.tier } }),
    ]);
    await this.record(caseId, actor, "override_redress", body.justification, { from_pence: before, to_pence: after, escalated_to: escalatedTo });
    return { redressPence: after, approvalTier: tier, escalatedTo, letter };
  }

  async approve(caseId: string, actor: Session): Promise<{ status: "dispatched" | "escalated" | "on_hold"; escalatedTo?: Role; dispatchId?: string }> {
    const { row, ticket } = await this.loadActionable(caseId, actor);
    const letter = row.letter as unknown as LetterJson | null;
    if (!letter) throw new ServiceError(409, "no_letter");
    if (!letter.mandatory_clauses_present) throw new ServiceError(409, "clauses_missing", { missing: letter.missing_clauses ?? [] });
    const pending = (row.vulnerabilityFlags as unknown as FlagJson[]).filter((f) => f.reviewer_status === "pending").length;
    if (pending > 0) throw new ServiceError(409, "markers_pending", { pending });

    const decision = decideApproval(actor.role, this.approvalContext(row));
    if (!decision.ok && decision.code === "ROLE_NOT_PERMITTED") throw new ServiceError(403, "role_not_permitted");
    if (!decision.ok && decision.code === "CEILING_EXCEEDED") {
      // BR-08: above the reviewer's ceiling -> auto-escalate one tier, never approve
      await this.mustAudit(caseId, actor, "approval_auto_escalated", { escalated_to: decision.escalateTo, redress_pence: row.redressPence }, `Redress exceeds ${actor.role} ceiling; escalated to ${decision.escalateTo}`);
      await this.db.hitlTicket.update({ where: { ticketId: ticket.ticketId }, data: { requiredRoles: [decision.escalateTo], tier: ticket.tier + 1 } });
      await this.record(caseId, actor, "approval_auto_escalated", null, { escalated_to: decision.escalateTo });
      return { status: "escalated", escalatedTo: decision.escalateTo };
    }

    await this.mustAudit(caseId, actor, "approve_dispatch", { letter_version: letter.version, redress_pence: row.redressPence ?? 0, body_sha256: sha256(letter.body) }, `Approved dispatch of ${letter.template_id} v${letter.version}`);
    const sent = await this.dispatchLetter(row, letter);
    await this.record(caseId, actor, "approve_dispatch", null, { dispatched: sent.ok });
    if (!sent.ok) {
      await this.db.case.update({ where: { caseId }, data: { caseState: "on_hold", holdReason: "notification_failed" } });
      return { status: "on_hold" };
    }
    const now = this.clock();
    await this.db.$transaction([
      this.db.case.update({ where: { caseId }, data: { caseState: "closed", closedAt: now, holdReason: null } }),
      this.db.hitlTicket.update({ where: { ticketId: ticket.ticketId }, data: { status: "resolved", resolvedAt: now } }),
    ]);
    return { status: "dispatched", ...(sent.dispatchId ? { dispatchId: sent.dispatchId } : {}) };
  }

  private async dispatchLetter(
    row: { caseId: string; runCount: number; customerId: string; slaTier: string | null; customer: { preferredChannel: string } },
    letter: LetterJson,
  ): Promise<{ ok: boolean; dispatchId?: string }> {
    const args: NotifyInput = {
      case_id: row.caseId, recipient: row.customerId, channel: row.customer.preferredChannel as NotifyInput["channel"], document_ref: `LTR-${row.caseId}-v${letter.version}`,
      template_id: letter.template_id, priority: (row.slaTier ?? "P3") as NotifyInput["priority"], idempotency_key: `${row.caseId}:run${row.runCount}:letter`,
    };
    const res = await this.rt.gateway.call<NotifyOutput>("notification-service", args as unknown as Record<string, unknown>, { caseId: row.caseId, stepId: "ATS14" });
    return res.ok && res.data?.status === "dispatched" ? { ok: true, dispatchId: res.data.dispatch_id } : { ok: false };
  }

  async retriage(caseId: string, actor: Session, body: { issueCategory?: IssueCategory; note: string }): Promise<RunSummary> {
    const { ticket } = await this.loadActionable(caseId, actor);
    await this.mustAudit(caseId, actor, "request_retriage", { issue_category: body.issueCategory ?? null, note: maskText(body.note) }, `Agent re-triage requested. ${body.note}`);
    await this.db.hitlTicket.update({ where: { ticketId: ticket.ticketId }, data: { status: "resolved", resolvedAt: this.clock() } });
    await this.record(caseId, actor, "retriage", body.note, { issue_category: body.issueCategory ?? null });
    return this.runCase(caseId, { reviewerHint: { ...(body.issueCategory ? { issueCategory: body.issueCategory } : {}), note: body.note } });
  }

  async escalate(caseId: string, actor: Session, reason: string): Promise<{ state: CaseState }> {
    const { row, ticket } = await this.loadActionable(caseId, actor);
    await this.mustAudit(caseId, actor, "escalate_to_investigations", { reason: maskText(reason) }, `Escalated to Investigations. ${reason}`);
    const hours = row.slaTier === "P1" ? 4 : 24;
    await this.db.$transaction([
      this.db.case.update({ where: { caseId }, data: { caseState: "escalated" } }),
      this.db.hitlTicket.update({ where: { ticketId: ticket.ticketId }, data: { kind: "investigation", requiredRoles: ["manager"], tier: ticket.tier + 1, dueAt: new Date(this.clock().getTime() + hours * 3_600_000) } }),
    ]);
    await this.record(caseId, actor, "escalate", reason, {});
    return { state: "escalated" };
  }

  /** Releases an on_hold case. Operations roles only (BR-12). What happens depends on why it was held. */
  async resume(caseId: string, actor: Session): Promise<{ state: CaseState }> {
    if (!OPERATE_ROLES.includes(actor.role)) throw new ServiceError(403, "role_not_permitted");
    const row = await this.db.case.findUnique({ where: { caseId }, include: { customer: true } });
    if (!row) throw new ServiceError(404, "not_found");
    if (row.caseState !== "on_hold") throw new ServiceError(409, "invalid_state", { state: row.caseState });
    await this.mustAudit(caseId, actor, "resume_hold", { hold_reason: row.holdReason }, `Hold released (${row.holdReason})`);
    await this.record(caseId, actor, "resume_hold", null, { hold_reason: row.holdReason });
    if (row.holdReason === "sla_breach") {
      await this.db.$transaction([
        this.db.case.update({ where: { caseId }, data: { caseState: "in_hitl_review", holdReason: null } }),
        this.db.hitlTicket.updateMany({ where: { caseId, status: "breached" }, data: { status: "open", dueAt: new Date(this.clock().getTime() + BREACH_RESUME_HOURS * 3_600_000) } }),
      ]);
      return { state: "in_hitl_review" };
    }
    if (row.holdReason === "notification_failed" && row.letter) {
      const sent = await this.dispatchLetter(row, row.letter as unknown as LetterJson);
      if (sent.ok) {
        await this.db.case.update({ where: { caseId }, data: { caseState: "closed", closedAt: this.clock(), holdReason: null } });
        return { state: "closed" };
      }
      return { state: "on_hold" };
    }
    const r = await this.runCase(caseId);
    return { state: r.state };
  }

  /** AC-6.8 / BR-09..12: an open review ticket past its due time breaches -> case on_hold and the ticket moves one tier up. */
  async sweepSla(): Promise<number> {
    const now = this.clock();
    const due = await this.db.hitlTicket.findMany({ where: { status: "open", dueAt: { lt: now } }, include: { case: { select: { caseState: true } } } });
    let n = 0;
    for (const t of due) {
      if (!ACTIONABLE.includes(t.case.caseState as CaseState)) continue;
      const roles = [...new Set((t.requiredRoles as string[]).map((r) => nextRole(r as Role)))];
      const ok = await this.audit(t.caseId, null, "sla_breach_hold_and_escalate", { ticket_id: t.ticketId, due_at: t.dueAt.toISOString(), escalated_to: roles }, `Review SLA breached for ${t.ticketId}; case held and escalated to ${roles.join(", ")}`);
      if (!ok) continue; // never change state without an audit record; retried on the next sweep
      await this.db.$transaction([
        this.db.hitlTicket.update({ where: { ticketId: t.ticketId }, data: { status: "breached", tier: t.tier + 1, requiredRoles: roles } }),
        this.db.case.update({ where: { caseId: t.caseId }, data: { caseState: "on_hold", holdReason: "sla_breach" } }),
      ]);
      n += 1;
    }
    if (n) this.log({ level: "warn", msg: "review SLA breaches processed", count: n });
    return n;
  }
}
