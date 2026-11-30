// Shared AGN4 types. Output keys are snake_case because they mirror agn4-draft.schema.json exactly.
import type { ApprovalTier, IssueCategory, SlaTier } from "@clearview/db/domain";
import type { StepResult } from "../common.js";
import type { HitlReason } from "../../engine/stp-gate.js";
import type { LiabilityDetermination, PolicyHandshake } from "../policy/types.js";
import type { VulnerabilityFlag } from "../triage/types.js";
import type { DeadlineType, TemplateId } from "./letter.js";

export type { StepResult, HitlReason };

export interface CustomerProfile {
  customer_id: string;
  display_name: string;
  preferred_channel: "email" | "sms" | "letter";
  tier: "standard" | "premier" | "wealth" | "sme";
  vulnerable: boolean;
}

export interface LegalDeadlineFlags {
  legal_threat: boolean;
  fca_deadline_at: string;
  deadline_type: DeadlineType;
  hours_remaining: number;
}

export interface DraftInput {
  case_id: string;
  run_no: number;
  /** Null when AGN3 escalated or the case never reached policy (manual categorisation). */
  policy_handshake: PolicyHandshake | null;
  determination: LiabilityDetermination | null;
  vulnerability_flags: VulnerabilityFlag[];
  legal_deadline_flags: LegalDeadlineFlags;
  customer_profile: CustomerProfile;
  policy_escalation_reason?: string;
  extra_hitl_reasons?: HitlReason[];
  sla_tier: SlaTier;
  issue_category: IssueCategory | null;
  /** Redress in integer pence from ENG1 (the policy handshake carries pounds for display). */
  redress_pence: number;
  approval_tier: ApprovalTier | null;
  exceeds_delegated_authority: boolean;
  aggregate_confidence: number;
  /** The decision-time clock (injectable for tests / replay). */
  now: Date;
}

export interface StpDecisionOut {
  stp_decision: "stp_dispatch" | "hitl_route";
  hard_stop_flags: { vulnerable_marker: boolean; redress_over_150: boolean; legal_or_deadline: boolean };
  hitl_reasons: HitlReason[];
  aggregate_confidence: number;
}

export interface ResolutionLetter {
  case_id: string;
  template_id: TemplateId;
  body: string;
  mandatory_clauses_present: boolean;
  missing_clauses?: string[];
  version: number;
}

export interface DispatchResult {
  dispatch_id: string;
  status: "dispatched" | "held" | "failed";
  dispatched_at: string;
  idempotency_key: string;
}

export interface HitlTicketOut {
  ticket_id: string;
  case_id: string;
  kind: "hitl_review" | "investigation";
  reasons: HitlReason[];
  required_roles: ("vulnerable_specialist" | "analyst" | "lead" | "manager" | "ops_manager")[];
  due_at: string;
}

export interface DraftOutput {
  stp_decision: StpDecisionOut;
  resolution_letter?: ResolutionLetter | null;
  dispatch_result?: DispatchResult;
  hitl_ticket?: HitlTicketOut;
  audit_entry?: { trace_id: string; immutable_hash: string };
}

/** Why a case ended in on_hold after ATS14 (BR-04 and notification failure). */
export type HoldReason = "audit_write_failed" | "notification_failed";

export interface DraftResult {
  output: DraftOutput;
  holdReason?: HoldReason;
  /** Review SLA metadata for the orchestrator (rule that set the due time). */
  reviewRule?: string;
  steps: StepResult[];
}

// ---- ATS13 model provider contract - mirrors agn4-draft.schema.json#/$defs/LlmLetterOutput ----
export interface LetterModelInput {
  template: TemplateId;
  display_name: string;
  case_id: string;
  category: IssueCategory;
  outcome: "upheld" | "not_upheld";
  scope: "full" | "partial" | "none";
  redress_pence: number;
  disp_citations: string[];
  vulnerable: boolean;
  rationale: string;
}
export interface LetterModelOutput {
  body: string;
  confidence: number;
}
export interface LetterModel {
  readonly name: string;
  draft(input: LetterModelInput): Promise<LetterModelOutput>;
}
