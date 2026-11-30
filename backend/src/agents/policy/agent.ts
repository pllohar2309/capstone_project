// AGN3 Policy Agent - ATS10..ATS11.
//   ATS10 ground the decision in FCA DISP policy and precedent (model + TOL2, AMBER): outcome, citations, band
//   ATS11 calculate redress (ENG1, deterministic): redress = verified loss + band payout, approval tier, hard-stop flag
// No determination is ever emitted without >= 1 DISP and >= 1 precedent citation that TOL2 actually returned (BR-06).
// Low grounding confidence (< 0.80), a Context Studio outage, an unusable evidence package or an uncited answer all end in
// escalation with NO determination and NO redress (AC-4.2). Money is computed in pence by ENG1, never by the model.
import {
  DEADLINE_HARD_STOP_HOURS, GROUNDING_CONFIDENCE_FLOOR, detrimentTokens, lossBandOf,
} from "@clearview/db/domain";
import { calculateRedress, redressOverHardStop } from "../../engine/redress.js";
import { validate } from "../../lib/schemas.js";
import type { ContextQueryOutput } from "../../mcp/context-broker.js";
import type { McpGateway, ToolCallRecord } from "../../mcp/gateway.js";
import { elapsedMs, nowMs, resilient, round2, type Log } from "../common.js";
import { HeuristicPolicyModel } from "./heuristic-model.js";
import type {
  EscalationReason, GroundingOutput, PolicyInput, PolicyModel, PolicyOutput, PolicyResult, StepResult,
} from "./types.js";

export interface PolicyDeps {
  gateway: McpGateway;
  model: PolicyModel;
  log?: Log;
}

const fallbackModel = new HeuristicPolicyModel();
const pounds = (pence: number): number => pence / 100;

/** Query text sent to TOL2: finding + detriment tokens + category. Never contains customer text or PII. */
export function buildContextQuery(i: PolicyInput): { query_text: string; evidence_summary: string } {
  const f = i.evidence.findings.map((x) => x.type).join(" ");
  const d = i.evidence.detriment;
  // not-upheld findings have no refundable loss, but precedents are indexed by the amount in dispute, so query on that
  const disputed = Math.max(i.evidence.verified_loss_pence, ...i.evidence.findings.map((x) => x.amount_pence ?? 0));
  // the corpus indexes monetary categories as low/mid/high (never "none"); data-privacy precedents are indexed "none"
  const raw = lossBandOf(disputed);
  const lossBand = raw === "none" && i.evidenceHandshake.issue_category !== "data_privacy_concerns" ? "low" : raw;
  return {
    query_text: `Finding ${f}. ${detrimentTokens(lossBand, d.consequential, d.sensitive)}. Category ${i.evidenceHandshake.issue_category}.`,
    evidence_summary: i.evidence.findings.map((x) => x.summary).join(" ").slice(0, 4000),
  };
}

export async function runPolicy(input: PolicyInput, deps: PolicyDeps): Promise<PolicyResult> {
  const { evidenceHandshake: eh, evidence, triage } = input;
  const steps: StepResult[] = [];
  const calls: ToolCallRecord[] = [];
  const t10 = nowMs();

  const escalate = (reason: EscalationReason, grounding: number, summary: string, extra: Record<string, unknown> = {}): PolicyResult => {
    const output: PolicyOutput = { status: "escalated", escalation_reason: reason, grounding_confidence: round2(grounding) };
    validate("agn3-policy", "Output", output);
    steps.push({
      stepId: "ATS10", status: "paused", latencyMs: elapsedMs(t10), confidence: round2(grounding), summary, decision: { status: "escalated", escalation_reason: reason, ...extra }, mcpCalls: calls,
      hardStops: { policy_escalated: true },
    });
    deps.log?.({ level: "warn", msg: "policy escalated", case_id: eh.case_id, reason });
    return { output, redressPence: 0, verifiedLossPence: 0, steps };
  };

  // an unusable evidence package cannot ground a determination
  const real = evidence.findings.filter((f) => f.type !== "ambiguous_dispute");
  if (evidence.findings.length === 0 || real.length === 0) {
    return escalate("evidence_unusable", 0, evidence.findings.length === 0 ? "No finding could be evidenced: escalate for human investigation" : "Dispute is ambiguous on the evidence held: escalate for human investigation", {
      finding_types: evidence.findings.map((f) => f.type),
    });
  }

  // ---- TOL2: hybrid retrieval over the governed DISP rule base + precedent corpus ----------------------------------
  const q = buildContextQuery(input);
  const res = await deps.gateway.call<ContextQueryOutput>(
    "context-broker-hybrid-query",
    { issue_category: eh.issue_category, evidence_summary: q.evidence_summary, query_text: q.query_text, top_k: 5 },
    { caseId: eh.case_id, stepId: "ATS10" },
  );
  calls.push(res.record);
  if (!res.ok || !res.data) return escalate("context_studio_unavailable", 0, "Context Studio unavailable: no determination asserted");
  const ctx = res.data;
  if (ctx.citations.length === 0 || ctx.matched_precedents.length === 0) return escalate("uncited_determination", 0, "Retrieval returned no citable source: no determination asserted");
  if (ctx.confidence_score < GROUNDING_CONFIDENCE_FLOOR) {
    return escalate("low_grounding_confidence", ctx.confidence_score, `Grounding confidence ${ctx.confidence_score.toFixed(2)} below ${GROUNDING_CONFIDENCE_FLOOR.toFixed(2)}: no determination asserted`, { top_similarity: ctx.matched_precedents[0]?.similarity });
  }

  // ---- ATS10: model proposes the determination; code verifies provenance and consistency ------------------------------
  const allowed = new Set(ctx.citations);
  const matchedById = new Map(ctx.matched_precedents.map((p) => [p.node_id, p]));
  const upheldBands = new Set(ctx.matched_precedents.filter((p) => p.outcome === "upheld" && p.redress_band !== "none").map((p) => p.redress_band));
  const grounding = await resilient<GroundingOutput>({
    label: "ATS10", schema: "agn3-policy", def: "LlmGroundingOutput", provider: deps.model.name, ...(deps.log ? { log: deps.log } : {}),
    primary: () => deps.model.ground({ category: eh.issue_category, findingTypes: evidence.findings.map((f) => f.type), evidenceSummary: q.evidence_summary, conflicts: evidence.conflicts, context: ctx }),
    fallback: () => fallbackModel.ground({ category: eh.issue_category, findingTypes: evidence.findings.map((f) => f.type), evidenceSummary: q.evidence_summary, conflicts: evidence.conflicts, context: ctx }),
    check: (v) => {
      // provenance: every citation must be a node TOL2 returned; at least one DISP and one precedent that supports the outcome
      for (const c of [...v.disp_citations, ...v.precedent_citations]) if (!allowed.has(c)) throw new Error("citation not returned by the context broker");
      if (v.disp_citations.length === 0 || v.precedent_citations.length === 0) throw new Error("determination is uncited");
      if (!v.precedent_citations.some((id) => matchedById.get(id)?.outcome === v.outcome)) throw new Error("no cited precedent supports the outcome");
      if (v.outcome === "upheld" && v.redress_band && !upheldBands.has(v.redress_band)) throw new Error("band not supported by matched precedents");
      if (v.reasoning.length < 20) throw new Error("reasoning too short");
    },
  });
  const g = grounding.value;
  // consistency: a determination that contradicts the precedent vote is not grounded
  const disagrees = ctx.liability_outcome !== undefined && g.outcome !== ctx.liability_outcome;
  const groundingConfidence = round2(disagrees ? Math.min(0.5, g.confidence) : Math.min(g.confidence, ctx.confidence_score));
  if (groundingConfidence < GROUNDING_CONFIDENCE_FLOOR) {
    return escalate("low_grounding_confidence", groundingConfidence, `Determination not consistent with grounded precedent (confidence ${groundingConfidence.toFixed(2)}): no determination asserted`);
  }
  const bandFinal = g.outcome === "upheld" ? (g.redress_band ?? (ctx.liability_band !== "none" ? ctx.liability_band : null)) : null;
  steps.push({
    stepId: "ATS10", status: "completed", latencyMs: elapsedMs(t10), confidence: groundingConfidence,
    summary: `${g.outcome === "upheld" ? "Upheld" : "Not upheld"} (${g.uphold_scope}) on ${g.disp_citations.join(", ")} + ${g.precedent_citations.join(", ")}`,
    decision: {
      outcome: g.outcome, uphold_scope: g.uphold_scope, redress_band: bandFinal, disp_citations: g.disp_citations, precedent_citations: g.precedent_citations,
      grounding_confidence: groundingConfidence, provider: deps.model.name, fallback_used: grounding.usedFallback, top_similarity: ctx.matched_precedents[0]?.similarity,
    },
    mcpCalls: calls,
  });

  // ---- ATS11: redress (ENG1: deterministic, integer pence) ---------------------------------------------------------
  const t11 = nowMs();
  const calc = calculateRedress({ outcome: g.outcome, band: bandFinal, verifiedLossPence: evidence.verified_loss_pence });
  const hardStops = {
    vulnerable_marker: triage.mandatory_pause,
    redress_over_150: redressOverHardStop(calc.redressPence),
    legal_or_deadline: triage.legal_threat || input.hoursToDeadline < DEADLINE_HARD_STOP_HOURS,
  };
  const aggregate = round2(Math.min(triage.category_confidence, evidence.confidence, groundingConfidence));
  const redress = {
    redress_amount: pounds(calc.redressPence), verified_loss: pounds(calc.verifiedLossPence), band_payout: pounds(calc.bandPayoutPence) as 0 | 25 | 200 | 500,
    approval_tier: calc.approvalTier, exceeds_delegated_authority: calc.exceedsDelegatedAuthority,
  };
  const output: PolicyOutput = {
    status: "grounded", grounding_confidence: groundingConfidence,
    liability_determination: {
      case_id: eh.case_id, outcome: g.outcome, uphold_scope: g.uphold_scope, disp_citations: g.disp_citations, precedent_citations: g.precedent_citations,
      redress_band: bandFinal, grounding_confidence: groundingConfidence, reasoning: g.reasoning,
    },
    redress_calculation: redress,
    policy_handshake: {
      case_id: eh.case_id, liability_outcome: g.outcome, disp_citations: g.disp_citations, precedent_citations: g.precedent_citations, redress_amount: redress.redress_amount,
      approval_tier: calc.approvalTier, grounding_confidence: groundingConfidence, aggregate_confidence: aggregate, hard_stop_flags: hardStops, uphold_scope: g.uphold_scope,
      exceeds_delegated_authority: calc.exceedsDelegatedAuthority,
    },
  };
  validate("agn3-policy", "Output", output);
  steps.push({
    stepId: "ATS11", status: "completed", latencyMs: elapsedMs(t11), confidence: 1,
    summary: `Redress Â£${redress.redress_amount.toFixed(2)} = loss Â£${redress.verified_loss.toFixed(2)} + band Â£${redress.band_payout.toFixed(2)}; approver ${calc.approvalTier}${hardStops.redress_over_150 ? "; over Â£150 hard-stop" : ""}`,
    decision: { redress_pence: calc.redressPence, verified_loss_pence: calc.verifiedLossPence, band_payout_pence: calc.bandPayoutPence, approval_tier: calc.approvalTier, exceeds_delegated_authority: calc.exceedsDelegatedAuthority, aggregate_confidence: aggregate },
    hardStops: { redress_over_150: hardStops.redress_over_150 },
  });
  deps.log?.({ level: "info", msg: "policy complete", case_id: eh.case_id, outcome: g.outcome, redress_pence: calc.redressPence, grounding: groundingConfidence });
  return { output, redressPence: calc.redressPence, verifiedLossPence: calc.verifiedLossPence, steps };
}
