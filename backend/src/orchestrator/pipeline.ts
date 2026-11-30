// End-to-end case pipeline: AGN1 Triage -> AGN2 Evidence -> AGN3 Policy -> AGN4 Draft (ATS1..ATS14).
// This module is persistence-free: every durable effect goes through an MCP tool (TOL4 audit, TOL3 notification) or is returned
// to the caller as data, so the same code drives the REST orchestrator (Postgres) and the offline evaluation (in-memory).
// BR-04: every step is audited (TOL4) before the case can reach "dispatched" or "closed". A failed audit write => on_hold.
import { createHash } from "node:crypto";
import { hoursBetween, STEP_META, type ApprovalTier, type CaseState, type Channel, type IssueCategory, type MarkerId, type StepId } from "@clearview/db/domain";
import { runDraft } from "../agents/draft/agent.js";
import { deadlineTypeFor } from "../agents/draft/letter.js";
import type { DraftResult, HitlReason, LetterModel } from "../agents/draft/types.js";
import { runEvidence } from "../agents/evidence/agent.js";
import type { EvidenceModel, EvidenceResult } from "../agents/evidence/types.js";
import { runPolicy } from "../agents/policy/agent.js";
import type { PolicyModel, PolicyResult } from "../agents/policy/types.js";
import type { StepResult } from "../agents/common.js";
import { runTriage } from "../agents/triage/agent.js";
import type { OpenCaseRef, TriageModel, TriageResult } from "../agents/triage/types.js";
import type { McpGateway } from "../mcp/gateway.js";
import type { AuditInput, AuditOutput } from "../mcp/audit-logger.js";

export interface Models {
  triage: TriageModel;
  evidence: EvidenceModel;
  policy: PolicyModel;
  letter: LetterModel;
}

export interface PipelineCase {
  caseId: string;
  customerId: string;
  channel: Channel;
  rawComplaintText: string;
  receivedAt: Date;
  fcaDeadlineAt: Date;
  accountIds: string[];
  /** Ingestion clock: "hours to deadline" and the 90-day evidence window are measured from here (replayable). */
  asOf: Date;
}
export interface PipelineCustomer {
  displayName: string;
  preferredChannel: "email" | "sms" | "letter";
  tier: "standard" | "premier" | "wealth" | "sme";
  kycFlags: MarkerId[];
}
export interface PipelineRun {
  case: PipelineCase;
  customer: PipelineCustomer;
  openCases: OpenCaseRef[];
  runNo: number;
  /** Wall clock used for human-review due times. */
  now: Date;
  reviewerHint?: { issueCategory?: IssueCategory; note?: string };
}

export interface RecordedStep extends StepResult {
  agentId: "AGN1" | "AGN2" | "AGN3" | "AGN4";
  zone: "GREEN" | "AMBER";
  runNo: number;
}

export interface PipelineOutcome {
  finalState: CaseState;
  holdReason?: string;
  steps: RecordedStep[];
  triage: TriageResult;
  evidence?: EvidenceResult;
  policy?: PolicyResult;
  draft?: DraftResult;
  stpDecision?: DraftResult["output"]["stp_decision"];
  hitlReasons: HitlReason[];
  aggregateConfidence: number;
  redressPence: number;
  approvalTier: ApprovalTier | null;
  /** Set when AGN1 short-circuited the pipeline as a duplicate. */
  duplicateOf: string | null;
}

export interface PipelineDeps {
  gateway: McpGateway;
  models: Models;
  log?: (e: Record<string, unknown>) => void;
  /** Optional hook: the persisting orchestrator keeps case_state current as the case advances. */
  onState?: (state: CaseState) => Promise<void>;
}

const PROMPT_VERSION: Record<string, string> = { AGN1: "agn1-triage@1.0.0", AGN2: "agn2-evidence@1.0.0", AGN3: "agn3-policy@1.0.0", AGN4: "agn4-draft@1.0.0" };
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export async function runPipeline(run: PipelineRun, deps: PipelineDeps): Promise<PipelineOutcome> {
  const { case: c, customer } = run;
  const steps: RecordedStep[] = [];
  const record = (rs: StepResult[], agentId: RecordedStep["agentId"]): RecordedStep[] =>
    rs.map((s) => ({ ...s, agentId, zone: STEP_META[s.stepId].zone, runNo: run.runNo }));

  /** Writes one audit record per step (TOL4). Returns false if any write failed (BR-04). */
  const audit = async (rs: RecordedStep[], models: Record<string, string>, extra: Partial<Record<StepId, { rules?: string[]; sources?: string[] }>> = {}): Promise<boolean> => {
    for (const s of rs) {
      const meta = STEP_META[s.stepId];
      const args: AuditInput = {
        case_id: c.caseId, step_id: s.stepId, agent_id: meta.engine && !meta.ai ? "ENG1" : s.agentId,
        context_payload_hash: sha256(JSON.stringify(s.decision)),
        decision_output: s.decision, reasoning: s.summary, confidence_score: Math.min(1, Math.max(0, s.confidence)),
        model_version: meta.ai ? (models[s.agentId] ?? "heuristic") : "deterministic", prompt_version: meta.ai ? (PROMPT_VERSION[s.agentId] as string) : "n/a",
        mcp_calls: (s.mcpCalls ?? []) as unknown as Record<string, unknown>[], data_sources: extra[s.stepId]?.sources ?? [], fca_rule_refs: extra[s.stepId]?.rules ?? [], latency_ms: s.latencyMs,
      };
      const res = await deps.gateway.call<AuditOutput>("audit-logger", args as unknown as Record<string, unknown>, { caseId: c.caseId, stepId: s.stepId });
      if (!res.ok) return false;
    }
    return true;
  };
  const modelNames = { AGN1: deps.models.triage.name, AGN2: deps.models.evidence.name, AGN3: deps.models.policy.name, AGN4: deps.models.letter.name };
  const held = async (state: CaseState, reason: string, partial: Partial<PipelineOutcome> & { triage: TriageResult }): Promise<PipelineOutcome> => ({
    finalState: state, holdReason: reason, steps, hitlReasons: [], aggregateConfidence: 0, redressPence: 0, approvalTier: null, duplicateOf: null, ...partial,
  });

  // ---- AGN1: ATS1..ATS7 --------------------------------------------------------------------------------------------------------
  const triage = await runTriage(
    { caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.rawComplaintText, receivedAt: c.receivedAt, fcaDeadlineAt: c.fcaDeadlineAt, asOf: c.asOf, accountIds: c.accountIds, kycFlags: customer.kycFlags, ...(run.reviewerHint ? { reviewerHint: run.reviewerHint } : {}) },
    { model: deps.models.triage, openCases: run.openCases, ...(deps.log ? { log: deps.log } : {}) },
  );
  const tri = triage.output;
  const triSteps = record(triage.steps as StepResult[], "AGN1");
  steps.push(...triSteps);
  if (!(await audit(triSteps, modelNames))) return held("on_hold", "audit_write_failed", { triage });
  await deps.onState?.("triaged");

  if (tri.status === "duplicate") {
    return { finalState: "closed", steps, triage, hitlReasons: [], aggregateConfidence: tri.category_confidence, redressPence: 0, approvalTier: null, duplicateOf: tri.duplicate_of };
  }

  const hoursToDeadline = hoursBetween(c.asOf, c.fcaDeadlineAt);
  const deadlineType = deadlineTypeFor(c.receivedAt, run.now.getTime() > c.asOf.getTime() ? run.now : c.asOf);
  const profile = { customer_id: c.customerId, display_name: customer.displayName, preferred_channel: customer.preferredChannel, tier: customer.tier, vulnerable: tri.vulnerability_flags.length > 0 };
  const flags = { legal_threat: tri.legal_threat, fca_deadline_at: c.fcaDeadlineAt.toISOString(), deadline_type: deadlineType, hours_remaining: hoursToDeadline };
  const extra: HitlReason[] = [];
  if (tri.injection_suspected) extra.push("prompt_injection_suspected");

  let evidence: EvidenceResult | undefined;
  let policy: PolicyResult | undefined;
  let handshake = null as PolicyResult["output"]["policy_handshake"] | null;
  let aggregate = tri.category_confidence;
  let escalationReason: string | undefined;

  if (tri.status === "manual_categorisation_required" || !tri.triage_handshake) {
    extra.push("manual_categorisation_required");
  } else {
    // ---- AGN2: ATS8..ATS9 ---------------------------------------------------------------------------------------------------
    evidence = await runEvidence({ handshake: tri.triage_handshake, rawComplaintText: c.rawComplaintText, runNo: run.runNo }, { gateway: deps.gateway, model: deps.models.evidence, ...(deps.log ? { log: deps.log } : {}) });
    const evSteps = record(evidence.steps, "AGN2");
    steps.push(...evSteps);
    if (!(await audit(evSteps, modelNames, { ATS8: { sources: evidence.output.evidence_package.source_status.map((s) => s.source_system) } }))) return held("on_hold", "audit_write_failed", { triage, evidence });
    await deps.onState?.("evidence_assembled");

    // ---- AGN3: ATS10..ATS11 -------------------------------------------------------------------------------------------------
    policy = await runPolicy(
      { evidenceHandshake: evidence.output.evidence_handshake, evidence: evidence.output.evidence_package, triage: tri.triage_handshake, hoursToDeadline },
      { gateway: deps.gateway, model: deps.models.policy, ...(deps.log ? { log: deps.log } : {}) },
    );
    const polSteps = record(policy.steps, "AGN3");
    steps.push(...polSteps);
    const rules = [...(policy.output.liability_determination?.disp_citations ?? []), ...(policy.output.liability_determination?.precedent_citations ?? [])];
    if (!(await audit(polSteps, modelNames, { ATS10: { rules }, ATS11: { rules } }))) return held("on_hold", "audit_write_failed", { triage, evidence, policy });
    await deps.onState?.("policy_determined");
    handshake = policy.output.policy_handshake ?? null;
    aggregate = handshake ? handshake.aggregate_confidence : Math.round(Math.min(tri.category_confidence, evidence.output.evidence_package.confidence) * 100) / 100;
    escalationReason = policy.output.escalation_reason;
  }

  await deps.onState?.("stp_gate");
  // ---- AGN4: ATS12..ATS14 ----------------------------------------------------------------------------------------------------
  const draftSteps: RecordedStep[] = [];
  const draft = await runDraft(
    {
      case_id: c.caseId, run_no: run.runNo, policy_handshake: handshake ?? null, determination: policy?.output.liability_determination ?? null, vulnerability_flags: tri.vulnerability_flags,
      legal_deadline_flags: flags, customer_profile: profile, ...(escalationReason ? { policy_escalation_reason: escalationReason } : {}), extra_hitl_reasons: extra, sla_tier: tri.sla_tier,
      issue_category: tri.issue_category, redress_pence: policy?.redressPence ?? 0, approval_tier: handshake?.approval_tier ?? null, exceeds_delegated_authority: handshake?.exceeds_delegated_authority ?? false,
      aggregate_confidence: aggregate, now: run.now,
    },
    {
      gateway: deps.gateway, model: deps.models.letter, ...(deps.log ? { log: deps.log } : {}),
      // ATS12/ATS13 are audited before ATS14's own audit record (BR-04 + chain order)
      auditSteps: async (rs) => {
        const rec = record(rs, "AGN4");
        draftSteps.push(...rec);
        return audit(rec, modelNames);
      },
    },
  );
  const ats14 = record(draft.steps.filter((s) => s.stepId === "ATS14"), "AGN4");
  steps.push(...draftSteps, ...ats14);

  const out = draft.output;
  const base = { triage, ...(evidence ? { evidence } : {}), ...(policy ? { policy } : {}), draft, stpDecision: out.stp_decision, hitlReasons: out.stp_decision.hitl_reasons, aggregateConfidence: aggregate, redressPence: policy?.redressPence ?? 0, approvalTier: handshake?.approval_tier ?? null, duplicateOf: null };
  if (draft.holdReason) return { ...base, finalState: "on_hold", holdReason: draft.holdReason, steps };
  if (out.dispatch_result?.status === "dispatched") return { ...base, finalState: "closed", steps };
  return { ...base, finalState: "in_hitl_review", steps };
}
