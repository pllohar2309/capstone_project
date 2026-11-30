// AGN4 Draft Agent - ATS12..ATS14.
//   ATS12 STP gate (ENG1, deterministic): hard-stops and confidence decide STP vs human review
//   ATS13 draft the resolution letter (model + code): DISP template, mandatory FOS clauses, exact redress figure
//   ATS14 audit then dispatch (ENG1 + TOL4 + TOL3): the audit write MUST succeed before anything is sent (BR-04)
// A failed audit write means: nothing is sent, nothing is closed, the case goes on_hold (AC-5.3).
import { createHash } from "node:crypto";
import { evaluateStpGate } from "../../engine/stp-gate.js";
import { routeForReview } from "../../engine/review-sla.js";
import { validate } from "../../lib/schemas.js";
import type { AuditInput, AuditOutput } from "../../mcp/audit-logger.js";
import type { McpGateway, ToolCallRecord } from "../../mcp/gateway.js";
import type { NotifyInput, NotifyOutput } from "../../mcp/notification-service.js";
import { elapsedMs, nowMs, resilient, round2, type Log } from "../common.js";
import { TEMPLATE_FOR, checkClauses, customerRationale, renderLetter, sanitiseLetterHtml } from "./letter.js";
import type {
  DispatchResult, DraftInput, DraftOutput, DraftResult, HitlReason, HitlTicketOut, HoldReason, LetterModel, ResolutionLetter, StepResult,
} from "./types.js";

export interface DraftDeps {
  gateway: McpGateway;
  model: LetterModel;
  log?: Log;
  /** Audits ATS12/ATS13 (TOL4) before the ATS14 audit record so the chain stays in step order. False = an audit write failed. */
  auditSteps?: (steps: StepResult[]) => Promise<boolean>;
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
const pounds = (pence: number): string => `Â£${(pence / 100).toFixed(2)}`;

export async function runDraft(input: DraftInput, deps: DraftDeps): Promise<DraftResult> {
  const steps: StepResult[] = [];
  const handshake = input.policy_handshake;
  const det = input.determination;

  // ---- ATS12: STP gate (ENG1) ---------------------------------------------------------------------------------------------
  const t12 = nowMs();
  const extra = input.extra_hitl_reasons ?? [];
  const gate = evaluateStpGate({
    aggregateConfidence: input.aggregate_confidence,
    vulnerableMarkerPresent: input.vulnerability_flags.length > 0 || (handshake?.hard_stop_flags.vulnerable_marker ?? false),
    redressPence: input.redress_pence,
    legalThreat: input.legal_deadline_flags.legal_threat,
    hoursToDeadline: input.legal_deadline_flags.hours_remaining,
    policyEscalated: handshake === null && !extra.includes("manual_categorisation_required"),
    manualCategorisation: extra.includes("manual_categorisation_required"),
    injectionSuspected: extra.includes("prompt_injection_suspected"),
    exceedsDelegatedAuthority: input.exceeds_delegated_authority,
  });
  let reasons: HitlReason[] = gate.hitl_reasons;
  steps.push({
    stepId: "ATS12", status: gate.stp_decision === "stp_dispatch" ? "completed" : "paused", latencyMs: elapsedMs(t12), confidence: round2(input.aggregate_confidence),
    summary: gate.stp_decision === "stp_dispatch" ? `STP eligible (confidence ${input.aggregate_confidence.toFixed(2)}, no hard-stop)` : `Routed to human review: ${reasons.join(", ")}`,
    decision: { stp_decision: gate.stp_decision, hitl_reasons: reasons, hard_stop_flags: gate.hard_stop_flags, aggregate_confidence: input.aggregate_confidence },
    hardStops: { ...gate.hard_stop_flags, policy_escalated: handshake === null && !extra.includes("manual_categorisation_required") },
  });

  // ---- ATS13: letter (only when there is a grounded determination to communicate) ---------------------------------------------
  const t13 = nowMs();
  let letter: ResolutionLetter | null = null;
  let letterConfidence = 1;
  if (handshake && det && input.issue_category) {
    const template = TEMPLATE_FOR[input.legal_deadline_flags.deadline_type];
    const params = {
      template, outcome: det.outcome, redressPence: input.redress_pence,
    };
    const modelInput = {
      template, display_name: input.customer_profile.display_name, case_id: input.case_id, category: input.issue_category, outcome: det.outcome, scope: det.uphold_scope,
      redress_pence: input.redress_pence, disp_citations: det.disp_citations, vulnerable: input.customer_profile.vulnerable || input.vulnerability_flags.length > 0,
      rationale: customerRationale({ outcome: det.outcome, category: input.issue_category }),
    };
    const r = await resilient({
      label: "ATS13", schema: "agn4-draft", def: "LlmLetterOutput", provider: deps.model.name, ...(deps.log ? { log: deps.log } : {}),
      primary: async () => {
        const out = await deps.model.draft(modelInput);
        return { ...out, body: sanitiseLetterHtml(out.body) };
      },
      fallback: async () => ({ body: renderLetter({ ...modelInput, template, displayName: modelInput.display_name, caseId: modelInput.case_id, category: modelInput.category, redressPence: modelInput.redress_pence, dispCitations: modelInput.disp_citations, scope: modelInput.scope }), confidence: 0.97 }),
      // the model's letter must pass the mandatory-clause check, otherwise the deterministic template is used instead
      check: (v) => {
        const c = checkClauses(v.body, params);
        if (!c.present) throw new Error(`letter failed clause check: ${c.missing.join(",")}`);
      },
    });
    const clauses = checkClauses(r.value.body, params);
    letterConfidence = r.value.confidence;
    letter = {
      case_id: input.case_id, template_id: template, body: r.value.body, mandatory_clauses_present: clauses.present, ...(clauses.present ? {} : { missing_clauses: clauses.missing }), version: 1,
    };
    validate("agn4-draft", "ResolutionLetter", letter);
    if (!clauses.present && !reasons.includes("letter_clause_check_failed")) reasons = [...reasons, "letter_clause_check_failed"];
    steps.push({
      stepId: "ATS13", status: "completed", latencyMs: elapsedMs(t13), confidence: round2(letterConfidence),
      summary: `${template} drafted, ${clauses.present ? "mandatory clauses present" : `clauses missing: ${clauses.missing.join(", ")}`}, redress ${pounds(input.redress_pence)}`,
      decision: { template_id: template, mandatory_clauses_present: clauses.present, missing_clauses: clauses.missing, provider: deps.model.name, fallback_used: r.usedFallback, redress_pence: input.redress_pence },
    });
  } else {
    steps.push({
      stepId: "ATS13", status: "skipped", latencyMs: elapsedMs(t13), confidence: 1, summary: "No letter drafted: no grounded determination to communicate",
      decision: { skipped: true, reason: input.policy_escalation_reason ?? (extra.includes("manual_categorisation_required") ? "manual_categorisation_required" : "no_determination") },
    });
  }

  // final gate result (the clause check can add a reason)
  const stp = reasons.length === 0 ? "stp_dispatch" : "hitl_route";
  const stpDecision = { stp_decision: stp as "stp_dispatch" | "hitl_route", hard_stop_flags: gate.hard_stop_flags, hitl_reasons: reasons, aggregate_confidence: gate.aggregate_confidence };
  validate("agn4-draft", "StpDecision", stpDecision);

  // ---- ATS14: audit FIRST (BR-04), then dispatch or route -----------------------------------------------------------------------
  const t14 = nowMs();
  const calls: ToolCallRecord[] = [];
  const idemBase = `${input.case_id}:run${input.run_no}`;
  const documentRef = letter ? `LTR-${input.case_id}-v${letter.version}` : "";
  const route = stp === "hitl_route" ? routeForReview(reasons, input.sla_tier, input.approval_tier) : null;
  const dueAt = route ? new Date(input.now.getTime() + route.slaHours * 3_600_000).toISOString() : undefined;

  const auditArgs: AuditInput = {
    case_id: input.case_id, step_id: "ATS14", agent_id: "AGN4",
    ...(letter ? { context_payload_ref: documentRef, context_payload_hash: sha256(letter.body) } : {}),
    decision_output: {
      stp_decision: stp, hitl_reasons: reasons, hard_stop_flags: gate.hard_stop_flags, aggregate_confidence: gate.aggregate_confidence, redress_pence: input.redress_pence,
      approval_tier: input.approval_tier, template_id: letter?.template_id ?? null, ...(route ? { review_roles: route.roles, review_sla_hours: route.slaHours, review_rule: route.rule } : {}),
    },
    reasoning: stp === "stp_dispatch" ? `STP: confidence ${input.aggregate_confidence.toFixed(2)} >= 0.90 and no hard-stop; ${letter?.template_id} dispatched.` : `Human review required: ${reasons.join(", ")}.`,
    confidence_score: round2(input.aggregate_confidence),
    data_sources: [], fca_rule_refs: det ? [...det.disp_citations, ...det.precedent_citations] : [],
  };
  const priorAudited = deps.auditSteps ? await deps.auditSteps(steps) : true;
  const audit = priorAudited
    ? await deps.gateway.call<AuditOutput>("audit-logger", auditArgs as unknown as Record<string, unknown>, { caseId: input.case_id, stepId: "ATS14" })
    : { ok: false as const, data: undefined, record: { tool: "audit-logger" as const, status: "error" as const, latencyMs: 1, attempts: 1 } };
  calls.push(audit.record);

  const finish = (output: DraftOutput, summary: string, status: "completed" | "paused", extraOut: Partial<DraftResult> = {}): DraftResult => {
    validate("agn4-draft", "Output", output);
    steps.push({ stepId: "ATS14", status, latencyMs: elapsedMs(t14), confidence: 1, summary, decision: { outcome: output.dispatch_result?.status ?? "hitl_ticket", stp_decision: stp }, mcpCalls: calls, hardStops: { ...gate.hard_stop_flags } });
    return { output, steps, ...extraOut };
  };

  // BR-04: no audit record => nothing is sent and the case is held
  if (!audit.ok || !audit.data) {
    const held: DispatchResult = { dispatch_id: `HELD-${input.case_id}-run${input.run_no}`, status: "held", dispatched_at: input.now.toISOString(), idempotency_key: `${idemBase}:letter` };
    deps.log?.({ level: "error", msg: "audit write failed; case held, nothing dispatched", case_id: input.case_id });
    return finish({ stp_decision: stpDecision, resolution_letter: letter, dispatch_result: held }, "Audit write failed: nothing dispatched, case held (BR-04)", "paused", { holdReason: "audit_write_failed" as HoldReason });
  }
  const auditEntry = { trace_id: audit.data.trace_id, immutable_hash: audit.data.immutable_hash };

  if (stp === "stp_dispatch" && letter) {
    const res = await deps.gateway.call<NotifyOutput>("notification-service", {
      case_id: input.case_id, recipient: input.customer_profile.customer_id, channel: input.customer_profile.preferred_channel, document_ref: documentRef,
      template_id: letter.template_id, priority: input.sla_tier, idempotency_key: `${idemBase}:letter`,
    } satisfies NotifyInput, { caseId: input.case_id, stepId: "ATS14" });
    calls.push(res.record);
    if (!res.ok || !res.data || res.data.status !== "dispatched") {
      const failed: DispatchResult = { dispatch_id: res.data?.dispatch_id ?? `FAILED-${input.case_id}-run${input.run_no}`, status: "failed", dispatched_at: input.now.toISOString(), idempotency_key: `${idemBase}:letter` };
      return finish({ stp_decision: stpDecision, resolution_letter: letter, dispatch_result: failed, audit_entry: auditEntry }, "Notification failed: case held for retry", "paused", { holdReason: "notification_failed" as HoldReason });
    }
    const sent: DispatchResult = { dispatch_id: res.data.dispatch_id, status: "dispatched", dispatched_at: res.data.dispatched_at, idempotency_key: `${idemBase}:letter` };
    return finish({ stp_decision: stpDecision, resolution_letter: letter, dispatch_result: sent, audit_entry: auditEntry }, `Dispatched ${letter.template_id} via ${input.customer_profile.preferred_channel} (${sent.dispatch_id})`, "completed");
  }

  // HITL route: ticket + internal alerts for the hard-stop conditions (AC-6.6)
  const alertReasons = reasons.filter((r) => ["vulnerable_marker", "legal_threat", "fca_deadline_under_48h", "redress_over_150"].includes(r));
  if (alertReasons.length) {
    const al = await deps.gateway.call<NotifyOutput>("notification-service", {
      case_id: input.case_id, recipient: (route?.roles[0] ?? "ops_manager").toString(), channel: "internal_alert", document_ref: `ALERT-${input.case_id}`,
      template_id: "INTERNAL-ALERT-v1", priority: input.sla_tier, idempotency_key: `${idemBase}:alert`, alert_reasons: alertReasons,
    } satisfies NotifyInput, { caseId: input.case_id, stepId: "ATS14" });
    calls.push(al.record);
  }
  const ticket: HitlTicketOut = {
    ticket_id: `HITL-${input.case_id.slice(4)}-${input.run_no}`, case_id: input.case_id, kind: route?.kind ?? "hitl_review", reasons, required_roles: route?.roles ?? ["analyst"], due_at: dueAt as string,
  };
  validate("agn4-draft", "HitlTicket", ticket);
  return finish({ stp_decision: stpDecision, resolution_letter: letter, hitl_ticket: ticket, audit_entry: auditEntry }, `HITL ticket ${ticket.ticket_id} for ${ticket.required_roles.join("+")} due ${ticket.due_at.slice(0, 16)}Z (${route?.rule})`, "paused", route ? { reviewRule: route.rule } : {});
}
