// Shared AGN3 types. Output keys are snake_case because they mirror agn3-policy.schema.json exactly.
import type { ApprovalTier, IssueCategory } from "@clearview/db/domain";
import type { EvidenceHandshake, EvidencePackage } from "../evidence/types.js";
import type { StepResult } from "../common.js";
import type { TriageHandshake } from "../triage/types.js";
import type { ContextQueryOutput } from "../../mcp/context-broker.js";

export type { StepResult };

export interface PolicyInput {
  evidenceHandshake: EvidenceHandshake;
  evidence: EvidencePackage;
  triage: TriageHandshake;
  /** Hours from ingestion to the FCA deadline (ENG1 hard-stop input). */
  hoursToDeadline: number;
}

export interface HardStopFlags {
  vulnerable_marker: boolean;
  redress_over_150: boolean;
  legal_or_deadline: boolean;
}

export interface LiabilityDetermination {
  case_id: string;
  outcome: "upheld" | "not_upheld";
  uphold_scope: "full" | "partial" | "none";
  disp_citations: string[];
  precedent_citations: string[];
  redress_band: "minor" | "moderate" | "severe" | null;
  grounding_confidence: number;
  reasoning: string;
}

export interface RedressCalculation {
  redress_amount: number;
  verified_loss: number;
  band_payout: 0 | 25 | 200 | 500;
  approval_tier: ApprovalTier;
  exceeds_delegated_authority: boolean;
}

export interface PolicyHandshake {
  case_id: string;
  liability_outcome: "upheld" | "not_upheld";
  disp_citations: string[];
  precedent_citations: string[];
  redress_amount: number;
  approval_tier: ApprovalTier;
  grounding_confidence: number;
  aggregate_confidence: number;
  hard_stop_flags: HardStopFlags;
  uphold_scope: "full" | "partial" | "none";
  exceeds_delegated_authority: boolean;
}

export type EscalationReason = "context_studio_unavailable" | "low_grounding_confidence" | "uncited_determination" | "evidence_unusable";

export interface PolicyOutput {
  status: "grounded" | "escalated";
  escalation_reason?: EscalationReason;
  liability_determination?: LiabilityDetermination;
  redress_calculation?: RedressCalculation;
  policy_handshake?: PolicyHandshake;
  grounding_confidence: number;
}

export interface PolicyResult {
  output: PolicyOutput;
  /** Integer pence figures (the schema carries pounds for display; money logic uses these). */
  redressPence: number;
  verifiedLossPence: number;
  steps: StepResult[];
}

// ---- ATS10 model provider contract - mirrors agn3-policy.schema.json#/$defs/LlmGroundingOutput ----
export interface GroundingInput {
  category: IssueCategory;
  findingTypes: string[];
  evidenceSummary: string;
  conflicts: string[];
  context: ContextQueryOutput;
}
export interface GroundingOutput {
  outcome: "upheld" | "not_upheld";
  uphold_scope: "full" | "partial" | "none";
  disp_citations: string[];
  precedent_citations: string[];
  redress_band: "minor" | "moderate" | "severe" | null;
  reasoning: string;
  confidence: number;
}
export interface PolicyModel {
  readonly name: string;
  ground(input: GroundingInput): Promise<GroundingOutput>;
}
