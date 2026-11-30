// Shared AGN1 types. Output keys are snake_case because they mirror agn1-triage.schema.json exactly.
import type { Channel, IssueCategory, MarkerCategory, MarkerId, SlaTier, StepId } from "@clearview/db/domain";

export interface TriageInput {
  caseId: string;
  customerId: string;
  channel: Channel;
  rawComplaintText: string;
  receivedAt: Date;
  fcaDeadlineAt: Date;
  /** Ingestion time: reference clock for "hours to FCA deadline" (case.created_at; `new Date()` on a live re-triage). */
  asOf: Date;
  accountIds: string[];
  /** Standing vulnerability flags held on the customer's FSC KYC record. */
  kycFlags: MarkerId[];
  /** Set only by a human on "Request Agent Re-triage". */
  reviewerHint?: { issueCategory?: IssueCategory; note?: string };
}

/** An existing case of the same customer, used by the ATS2 duplicate check. */
export interface OpenCaseRef {
  caseId: string;
  customerId: string;
  accountIds: string[];
  issueCategory: IssueCategory | null;
  receivedAt: Date;
}

export interface VulnerabilityFlag {
  marker_id: MarkerId;
  category: MarkerCategory;
  detection_confidence: number;
  reviewer_status: "pending";
  evidence_span?: string;
  source: "narrative" | "kyc";
  borderline?: boolean;
}

export interface TriageHandshake {
  case_id: string;
  customer_id: string;
  issue_category: IssueCategory;
  sla_tier: SlaTier;
  sentiment_score: number;
  vulnerability_flags: VulnerabilityFlag[];
  account_ids: string[];
  mandatory_pause: boolean;
  legal_threat: boolean;
  category_confidence: number;
}

export type TriageStatus = "triaged" | "duplicate" | "manual_categorisation_required";

export interface TriageOutput {
  status: TriageStatus;
  case_record: {
    case_id: string;
    customer_id: string;
    channel: Channel;
    raw_complaint_text: string;
    issue_category: IssueCategory | null;
    sla_tier: SlaTier;
    sentiment_score: number;
    vulnerability_flags: VulnerabilityFlag[];
    routing_decision: string;
    case_state: "intake" | "triaged";
  };
  issue_category: IssueCategory | null;
  secondary_category: IssueCategory | null;
  category_confidence: number;
  sentiment_score: number;
  vulnerability_flags: VulnerabilityFlag[];
  sla_tier: SlaTier;
  routing_decision: string;
  mandatory_pause: boolean;
  legal_threat: boolean;
  injection_suspected: boolean;
  duplicate_of: string | null;
  triage_handshake: TriageHandshake | null;
}

export interface StepResult {
  stepId: StepId;
  status: "completed" | "paused";
  latencyMs: number;
  confidence: number;
  summary: string;
  /** Decision + reasoning, persisted to the hash-chained audit trail by the orchestrator (TOL4). */
  decision: Record<string, unknown>;
  hardStops?: Record<string, boolean>;
}

export interface TriageResult {
  output: TriageOutput;
  steps: StepResult[];
}

// ---- model provider contract (LLM steps ATS3 / ATS4 / ATS5) - mirrors agn1-triage.schema.json $defs ----
export interface IntentOutput {
  issue_category: IssueCategory;
  secondary_category?: IssueCategory | null;
  confidence: number;
  rationale?: string;
}
export interface SentimentOutput {
  raw_score: number;
  confidence: number;
  signals?: string[];
}
export interface VulnerabilityOutput {
  markers: { marker_id: MarkerId; detection_confidence: number; evidence_span?: string; borderline?: boolean }[];
}

/** Implemented by the deterministic `heuristic` provider and (later) the `openai-compatible` provider. */
export interface TriageModel {
  readonly name: string;
  classifyIntent(cleanText: string): Promise<IntentOutput>;
  scoreSentiment(cleanText: string): Promise<SentimentOutput>;
  detectMarkers(cleanText: string): Promise<VulnerabilityOutput>;
}
