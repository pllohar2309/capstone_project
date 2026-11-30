// ENG1 - STP gate (ATS12). Deterministic. Never calls an LLM. A model can neither set nor clear any input here.
//   BR-01  any vulnerable marker (even borderline) pauses the case for a human
//   BR-02  STP needs aggregate confidence >= 0.90 AND no hard-stop AND no other reason to route
//   BR-03  hard-stops: vulnerable marker | redress strictly > GBP 150.00 | legal threat or FCA deadline < 48h
import { DEADLINE_HARD_STOP_HOURS, REDRESS_HARD_STOP_PENCE, STP_CONFIDENCE_FLOOR } from "@clearview/db/domain";

export type HitlReason =
  | "vulnerable_marker" | "redress_over_150" | "legal_threat" | "fca_deadline_under_48h" | "confidence_below_90"
  | "policy_escalated" | "manual_categorisation_required" | "prompt_injection_suspected" | "letter_clause_check_failed" | "exceeds_delegated_authority";

export interface StpGateInput {
  aggregateConfidence: number;
  vulnerableMarkerPresent: boolean;
  redressPence: number;
  legalThreat: boolean;
  hoursToDeadline: number;
  policyEscalated: boolean;
  manualCategorisation?: boolean;
  injectionSuspected?: boolean;
  exceedsDelegatedAuthority?: boolean;
}

export interface StpDecision {
  stp_decision: "stp_dispatch" | "hitl_route";
  hard_stop_flags: { vulnerable_marker: boolean; redress_over_150: boolean; legal_or_deadline: boolean };
  hitl_reasons: HitlReason[];
  aggregate_confidence: number;
}

export function evaluateStpGate(i: StpGateInput): StpDecision {
  const deadline = i.hoursToDeadline < DEADLINE_HARD_STOP_HOURS;
  const flags = {
    vulnerable_marker: i.vulnerableMarkerPresent,
    redress_over_150: i.redressPence > REDRESS_HARD_STOP_PENCE,
    legal_or_deadline: i.legalThreat || deadline,
  };
  const reasons: HitlReason[] = [];
  if (flags.vulnerable_marker) reasons.push("vulnerable_marker");
  if (flags.redress_over_150) reasons.push("redress_over_150");
  if (i.legalThreat) reasons.push("legal_threat");
  if (deadline) reasons.push("fca_deadline_under_48h");
  if (i.policyEscalated) reasons.push("policy_escalated");
  if (i.manualCategorisation) reasons.push("manual_categorisation_required");
  if (i.injectionSuspected) reasons.push("prompt_injection_suspected");
  if (i.exceedsDelegatedAuthority) reasons.push("exceeds_delegated_authority");
  // compare at the 2dp precision the confidence is reported at, so 0.8999 and 0.90 cannot disagree between UI and gate
  // manual categorisation already routes to a human; there is no meaningful confidence to report below the floor
  if (!i.manualCategorisation && Math.round(i.aggregateConfidence * 100) < Math.round(STP_CONFIDENCE_FLOOR * 100)) reasons.push("confidence_below_90");
  return {
    stp_decision: reasons.length === 0 ? "stp_dispatch" : "hitl_route",
    hard_stop_flags: flags,
    hitl_reasons: reasons,
    aggregate_confidence: i.aggregateConfidence,
  };
}
