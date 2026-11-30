// Shared AGN2 types. Output keys are snake_case because they mirror agn2-evidence.schema.json exactly.
import type { IssueCategory, SourceSystem } from "@clearview/db/domain";
import type { TriageHandshake } from "../triage/types.js";
import type { StepResult } from "../common.js";

export type { StepResult };

export interface EvidenceInput {
  handshake: TriageHandshake;
  /** Used only to read the amount the customer claims (conflict / completeness hint). Treated as data, never instructions. */
  rawComplaintText: string;
  /** Re-run counter (1 = first pass). Re-triage produces EVP-000123-R2, etc. */
  runNo: number;
}

export type Completeness = "complete" | "partial" | "failed" | "not_applicable";

export interface SourceStatus {
  source_system: SourceSystem;
  completeness_flag: Completeness;
  records: number;
  attempts: number;
  note?: string;
}

export interface EvidenceRecord {
  source_system: SourceSystem;
  record_id: string;
  event_timestamp: string;
  payload: Record<string, unknown>;
}

export type FindingType =
  | "duplicate_fee" | "incorrect_fee" | "fee_in_line_with_tariff"
  | "atm_dispense_failure" | "payment_debited_not_received" | "atm_payment_ok"
  | "unauthorised_card_use" | "repeat_merchant_use"
  | "disputed_loan_charge" | "loan_charge_in_line_with_terms" | "ambiguous_dispute"
  | "account_closure_delay" | "switching_failure" | "closure_in_line_with_process"
  | "data_access_or_sharing_breach" | "data_handling_in_line_with_policy"
  | "no_anomaly";

export interface Finding {
  type: FindingType;
  summary: string;
  amount_pence?: number;
  refundable_pence?: number;
  record_refs: { source_system: SourceSystem; record_id: string }[];
}

export interface Detriment {
  loss_band: "none" | "low" | "mid" | "high";
  consequential: boolean;
  sensitive: boolean;
}

export interface EvidencePackage {
  evidence_package_ref: string;
  case_id: string;
  items: EvidenceRecord[];
  completeness_flag: "complete" | "partial";
  conflicts: string[];
  findings: Finding[];
  gaps: string[];
  verified_loss_pence: number;
  claimed_amount_pence: number | null;
  source_status: SourceStatus[];
  timeline_summary: string;
  confidence: number;
  detriment: Detriment;
}

export interface EvidenceHandshake {
  case_id: string;
  issue_category: IssueCategory;
  evidence_package_ref: string;
  completeness_flag: "complete" | "partial";
  conflicts: string[];
  evidence_confidence: number;
}

export interface EvidenceOutput {
  evidence_package: EvidencePackage;
  completeness_flag: "complete" | "partial";
  evidence_handshake: EvidenceHandshake;
}

export interface EvidenceResult {
  output: EvidenceOutput;
  steps: StepResult[];
}

// ---- ATS9 model provider contract - mirrors agn2-evidence.schema.json#/$defs/LlmReconcileOutput ----
export interface ReconcileInput {
  category: IssueCategory;
  records: EvidenceRecord[];
  sourceStatus: SourceStatus[];
  claimedAmountPence: number | null;
}
export interface ReconcileOutput {
  findings: Finding[];
  conflicts: string[];
  timeline_summary: string;
  claimed_amount_pence?: number | null;
  confidence: number;
}
export interface EvidenceModel {
  readonly name: string;
  reconcile(input: ReconcileInput): Promise<ReconcileOutput>;
}
