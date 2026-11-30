// Shared domain constants - single source of truth for taxonomy, markers, SLA and redress scales.
// Mirrors specs/COMPLAINTS-01/contracts/schemas/common.schema.json.

export const CHANNELS = ["call_centre", "branch", "mobile_app", "email", "social_media"] as const;
export type Channel = (typeof CHANNELS)[number];

export const ISSUE_CATEGORIES = [
  "duplicate_charges_wrong_fees",
  "atm_payment_failures",
  "unauthorised_transactions",
  "mortgage_loan_disputes",
  "account_closure_switching",
  "data_privacy_concerns",
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<IssueCategory, string> = {
  duplicate_charges_wrong_fees: "Duplicate charges & wrong fees",
  atm_payment_failures: "ATM & payment failures",
  unauthorised_transactions: "Unauthorised transactions",
  mortgage_loan_disputes: "Mortgage & loan disputes",
  account_closure_switching: "Account closure & switching",
  data_privacy_concerns: "Data & privacy concerns",
};

/** SOP volume split (spec section 4). */
export const CATEGORY_WEIGHT: Record<IssueCategory, number> = {
  duplicate_charges_wrong_fees: 0.28,
  atm_payment_failures: 0.22,
  unauthorised_transactions: 0.18,
  mortgage_loan_disputes: 0.15,
  account_closure_switching: 0.1,
  data_privacy_concerns: 0.07,
};

export const SLA_TIERS = ["P1", "P2", "P3"] as const;
export type SlaTier = (typeof SLA_TIERS)[number];
export const SLA_HOURS: Record<SlaTier, number> = { P1: 4, P2: 24, P3: 72 };

export const MARKERS = [
  { id: "physical_disability_or_illness", category: "health" },
  { id: "mental_health_condition", category: "health" },
  { id: "cognitive_impairment", category: "health" },
  { id: "hearing_or_visual_impairment", category: "health" },
  { id: "bereavement", category: "life_event" },
  { id: "relationship_breakdown", category: "life_event" },
  { id: "job_loss_income_shock", category: "life_event" },
  { id: "caring_responsibilities", category: "life_event" },
  { id: "low_emotional_resilience", category: "resilience" },
  { id: "financial_difficulty_over_indebtedness", category: "resilience" },
  { id: "low_literacy_numeracy", category: "capability" },
  { id: "limited_english_proficiency", category: "capability" },
  { id: "low_digital_skills", category: "capability" },
] as const;
export type MarkerId = (typeof MARKERS)[number]["id"];
export type MarkerCategory = (typeof MARKERS)[number]["category"];
export const MARKER_IDS = MARKERS.map((m) => m.id) as MarkerId[];
export const MARKER_CATEGORY: Record<MarkerId, MarkerCategory> = Object.fromEntries(MARKERS.map((m) => [m.id, m.category])) as Record<MarkerId, MarkerCategory>;

export const SOURCE_SYSTEMS = ["T24", "CAMS", "FSC", "IVR"] as const;
export type SourceSystem = (typeof SOURCE_SYSTEMS)[number];

export const REDRESS_BAND_PENCE = { minor: 2500, moderate: 20000, severe: 50000 } as const;
export type RedressBand = keyof typeof REDRESS_BAND_PENCE;

/** Delegated approval matrix ceilings in pence (BR-08). */
export const APPROVAL_CEILING_PENCE = { analyst: 5000, lead: 25000, manager: 100000 } as const;
export type ApprovalTier = keyof typeof APPROVAL_CEILING_PENCE;
export const APPROVAL_ORDER: ApprovalTier[] = ["analyst", "lead", "manager"];

/** BR-03: strict greater-than. 15000 pence is NOT a hard-stop; 15001 is. */
export const REDRESS_HARD_STOP_PENCE = 15000;
export const STP_CONFIDENCE_FLOOR = 0.9;
export const DEADLINE_HARD_STOP_HOURS = 48;
export const GROUNDING_CONFIDENCE_FLOOR = 0.8;
export const CATEGORY_CONFIDENCE_FLOOR = 0.6;
export const DEDUP_WINDOW_DAYS = 7;
export const EVIDENCE_WINDOW_DAYS = 90;

export const CASE_STATES = ["intake", "triaged", "evidence_assembled", "policy_determined", "stp_gate", "dispatched", "in_hitl_review", "on_hold", "escalated", "closed"] as const;
export type CaseState = (typeof CASE_STATES)[number];

export const STEP_IDS = ["ATS1", "ATS2", "ATS3", "ATS4", "ATS5", "ATS6", "ATS7", "ATS8", "ATS9", "ATS10", "ATS11", "ATS12", "ATS13", "ATS14"] as const;
export type StepId = (typeof STEP_IDS)[number];

export const STEP_META: Record<StepId, { name: string; agent: "AGN1" | "AGN2" | "AGN3" | "AGN4"; engine: boolean; zone: "GREEN" | "AMBER"; ai: boolean }> = {
  ATS1: { name: "Ingest Complaint from Channel", agent: "AGN1", engine: true, zone: "GREEN", ai: false },
  ATS2: { name: "Validate & Deduplicate Case Record", agent: "AGN1", engine: true, zone: "GREEN", ai: false },
  ATS3: { name: "Extract Complaint Intent & Issue Category", agent: "AGN1", engine: false, zone: "GREEN", ai: true },
  ATS4: { name: "Score Sentiment & Weight Channel", agent: "AGN1", engine: false, zone: "GREEN", ai: true },
  ATS5: { name: "Detect Vulnerable Customer Markers", agent: "AGN1", engine: false, zone: "AMBER", ai: true },
  ATS6: { name: "Assign SLA Priority Tier", agent: "AGN1", engine: true, zone: "GREEN", ai: false },
  ATS7: { name: "Route Case to Owning Team", agent: "AGN1", engine: true, zone: "GREEN", ai: false },
  ATS8: { name: "Gather Multi-System Evidence", agent: "AGN2", engine: true, zone: "GREEN", ai: false },
  ATS9: { name: "Reconcile & Assemble Evidence Package", agent: "AGN2", engine: false, zone: "GREEN", ai: true },
  ATS10: { name: "Ground Decision in FCA DISP Policy & Precedent", agent: "AGN3", engine: false, zone: "AMBER", ai: true },
  ATS11: { name: "Calculate Redress Amount", agent: "AGN3", engine: true, zone: "AMBER", ai: false },
  ATS12: { name: "Evaluate STP Eligibility & HITL Hard-Stops", agent: "AGN4", engine: true, zone: "AMBER", ai: false },
  ATS13: { name: "Generate Resolution Letter", agent: "AGN4", engine: false, zone: "GREEN", ai: true },
  ATS14: { name: "Dispatch Resolution & Write Audit Trail", agent: "AGN4", engine: true, zone: "GREEN", ai: false },
};

export const ROLES = ["analyst", "lead", "manager", "vulnerable_specialist", "ops_manager", "compliance"] as const;
export type Role = (typeof ROLES)[number];

/** Routing table (ATS7): category x tier -> owning team. */
export const ROUTING_TABLE: Record<IssueCategory, string> = {
  duplicate_charges_wrong_fees: "Fees & Charges Team",
  atm_payment_failures: "Payments & ATM Operations Team",
  unauthorised_transactions: "Fraud & Disputes Team",
  mortgage_loan_disputes: "Lending Complaints Team",
  account_closure_switching: "Account Services & Switching Team",
  data_privacy_concerns: "Data Protection Office",
};
export const GENERAL_QUEUE = "General Triage Queue";
export const VULNERABLE_QUEUE = "Consumer Duty Vulnerable Customer Team";

/** Loss bands used to match precedents: low <= GBP150, mid <= GBP400, high > GBP400. */
export type LossBand = "none" | "low" | "mid" | "high";
export function lossBandOf(lossPence: number): LossBand {
  if (lossPence <= 0) return "none";
  if (lossPence <= 15000) return "low";
  if (lossPence <= 40000) return "mid";
  return "high";
}
/** Token vocabulary shared by precedent summaries, the AGN2 evidence package and the TOL2 query text. */
export function detrimentTokens(loss: LossBand, consequential: boolean, sensitive: boolean): string {
  return `lossband_${loss} consequential_${consequential ? "yes" : "no"} sensitive_${sensitive ? "yes" : "no"}`;
}

/** Money helpers - everything money-shaped is integer pence. */
export const penceToPounds = (p: number): number => Math.round(p) / 100;
export const poundsToPence = (p: number): number => Math.round(p * 100);
export const formatGBP = (pence: number): string => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Adds business days (Mon-Fri; UK bank holidays are out of scope for the capstone). */
export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from.getTime());
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return d;
}

export const hoursBetween = (a: Date, b: Date): number => (b.getTime() - a.getTime()) / 3_600_000;
