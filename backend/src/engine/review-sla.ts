// ENG1 - review routing and SLA deadlines (BR-09..BR-12). Deterministic.
//   BR-09  vulnerable-marker review (Vulnerable Customer Specialist): 2h for P1/P2, 4h for P3
//   BR-10  policy / liability review (Lead Analyst): 4h P1, 24h P2, 72h P3
//   BR-11  redress approval (per approval matrix): 4h P1, 24h P2 (P3 follows P2)
//   BR-12  operations manager: 1h for legal-threat and < 48h-deadline cases, otherwise 4h
// The ticket is due at the TIGHTEST applicable SLA. A breach moves the case to on_hold and escalates one tier (see orchestrator).
import type { ApprovalTier, SlaTier } from "@clearview/db/domain";
import type { HitlReason } from "./stp-gate.js";

export type ReviewRole = "vulnerable_specialist" | "analyst" | "lead" | "manager" | "ops_manager";

export interface ReviewRoute {
  roles: ReviewRole[];
  slaHours: number;
  kind: "hitl_review" | "investigation";
  /** Which business rule set the deadline. */
  rule: string;
}

export function routeForReview(reasons: HitlReason[], sla: SlaTier, approval: ApprovalTier | null): ReviewRoute {
  const roles = new Set<ReviewRole>();
  const limits: { hours: number; rule: string }[] = [];
  const has = (r: HitlReason): boolean => reasons.includes(r);

  if (has("vulnerable_marker")) {
    roles.add("vulnerable_specialist");
    limits.push({ hours: sla === "P3" ? 4 : 2, rule: "BR-09" });
  }
  if (has("policy_escalated")) {
    roles.add("lead");
    limits.push({ hours: sla === "P1" ? 4 : sla === "P2" ? 24 : 72, rule: "BR-10" });
  }
  if (has("redress_over_150") || has("exceeds_delegated_authority")) {
    roles.add(has("exceeds_delegated_authority") ? "manager" : approval && approval !== "analyst" ? approval : "lead");
    limits.push({ hours: sla === "P1" ? 4 : 24, rule: "BR-11" });
  }
  if (has("legal_threat") || has("fca_deadline_under_48h")) {
    roles.add("ops_manager");
    limits.push({ hours: 1, rule: "BR-12" });
  }
  if (has("confidence_below_90") || has("prompt_injection_suspected") || has("letter_clause_check_failed")) {
    roles.add("ops_manager");
    limits.push({ hours: 4, rule: "BR-12" });
  }
  if (has("manual_categorisation_required")) {
    roles.add("analyst");
    limits.push({ hours: sla === "P1" ? 4 : 24, rule: "BR-10" });
  }
  if (limits.length === 0) {
    roles.add("analyst");
    limits.push({ hours: 24, rule: "BR-10" });
  }
  const tight = limits.reduce((a, b) => (b.hours < a.hours ? b : a));
  return { roles: [...roles], slaHours: tight.hours, kind: has("policy_escalated") || has("manual_categorisation_required") ? "investigation" : "hitl_review", rule: tight.rule };
}
