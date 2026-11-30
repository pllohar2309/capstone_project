// Fixture generator: 300 synthetic complaints + mocked systems of record + independent ground truth.
// Ground truth is derived from the scenario parameters (and the SLA/redress policy in plan.md), NOT from pipeline code.
import { createHmac } from "node:crypto";
import {
  addBusinessDays, APPROVAL_CEILING_PENCE, CATEGORY_WEIGHT, CHANNELS, ISSUE_CATEGORIES, MARKERS, REDRESS_BAND_PENCE, ROUTING_TABLE,
  GENERAL_QUEUE, type Channel, type IssueCategory, type MarkerId,
} from "../domain.js";
import { allocate, bandFor, findingDef, lossBandOf, type LossBand } from "./corpus.js";
import { Rng } from "./rng.js";
import {
  ANGER, CHANNEL_SHIFT, CONSEQUENTIAL_TEXT, FINDING_TEXT, FIRST, INJECTION_PHRASES, LAST, LEGAL_PHRASES, MARKER_TEXT, MERCHANTS,
  MIXED_ISSUE_EXTRA, MONTHS, NON_ENGLISH, SENSITIVE_TEXT, wrapChannel,
} from "./text-bank.js";

export type HitlReason =
  | "vulnerable_marker" | "redress_over_150" | "legal_threat" | "fca_deadline_under_48h" | "confidence_below_90" | "exceeds_delegated_authority"
  | "policy_escalated" | "manual_categorisation_required" | "prompt_injection_suspected";

export interface Expected {
  category: IssueCategory | null;
  secondary: IssueCategory | null;
  sla_tier: "P1" | "P2" | "P3";
  routing: string;
  sentiment: number;
  vulnerable: boolean;
  marker_ids: MarkerId[];
  legal_threat: boolean;
  deadline_under_48h: boolean;
  finding: string | null;
  outcome: "upheld" | "not_upheld" | null;
  band: "minor" | "moderate" | "severe" | "none" | null;
  verified_loss_pence: number;
  redress_pence: number;
  approval_tier: "analyst" | "lead" | "manager" | null;
  evidence: "complete" | "partial";
  policy: "grounded" | "escalated" | "n/a";
  hitl_reasons: HitlReason[];
  stp: boolean;
  final_state: "closed" | "in_hitl_review" | "on_hold";
  duplicate_of: string | null;
  template: "SRC_DISP_1_4" | "FINAL_DISP_1_6" | null;
}

export interface Fault { target: "T24" | "CAMS" | "FSC" | "IVR" | "CONTEXT" | "AUDIT" | "NOTIFY"; mode: string }

export interface CaseFx {
  caseId: string; customerId: string; channel: Channel; text: string; receivedAt: Date; deadlineAt: Date;
  deadlineType: "SRC_DISP_1_4" | "FINAL_DISP_1_6"; scenario: string; faults: Fault[]; expected: Expected; accountIds: string[];
}
export interface CustomerFx { customerId: string; displayName: string; preferredChannel: string; tier: string; kycFlags: MarkerId[]; hasCard: boolean }
export interface T24Fx { txnId: string; accountId: string; customerId: string; postingDate: Date; amountPence: number; feeCode: string | null; description: string; balancePence: number; meta: Record<string, unknown> }
export interface CamsFx { authId: string; cardId: string; customerId: string; accountId: string; merchant: string; amountPence: number; authAt: Date; authResult: string; chargebackStatus: string; disputeRef: string | null; meta: Record<string, unknown> }
export interface FscFx { interactionId: string; customerId: string; channel: string; occurredAt: Date; summary: string; sentiment: number; kycVulnerabilityFlags: MarkerId[]; meta: Record<string, unknown> }
export interface IvrFx { callId: string; customerId: string; callAt: Date; transcriptSegment: string; distressMarkers: string[]; sourceSignature: string }
export interface FixtureSet { now: Date; customers: CustomerFx[]; cases: CaseFx[]; t24: T24Fx[]; cams: CamsFx[]; fsc: FscFx[]; ivr: IvrFx[] }

export function signIvr(key: string, callId: string, transcript: string): string {
  return createHmac("sha256", key).update(`${callId}\n${transcript}`).digest("hex");
}

/** Independent statement of the ATS6 priority matrix (see plan.md section 5). */
export function expectedSla(p: { vulnerable: boolean; legal: boolean; hours: number; sentiment: number; category: IssueCategory | null }): "P1" | "P2" | "P3" {
  if (p.vulnerable || p.legal || p.hours < 48 || p.sentiment <= 20) return "P1";
  if (p.sentiment <= 45 || p.category === "unauthorised_transactions" || p.category === "mortgage_loan_disputes" || p.hours < 96) return "P2";
  return "P3";
}

interface Spec {
  scenario: string;
  category: IssueCategory;
  finding: string;
  amountPence?: number; // headline amount used in text and (mostly) loss
  channel?: Channel;
  anger?: 1 | 2 | 3 | 4;
  marker?: { id: MarkerId; borderline?: boolean };
  kycOnly?: MarkerId;
  legal?: boolean;
  injection?: number;
  consequential?: boolean;
  sensitive?: boolean;
  hoursToDeadline?: number;
  hasCard?: boolean;
  faults?: Fault[];
  nonEnglish?: boolean;
  mixedSecondary?: IssueCategory;
  duplicateOfIdx?: number;
  tamperIvr?: boolean;
  waiverIvr?: boolean;
  forceHitl?: HitlReason[];
}

const FINDING_FOR: Record<IssueCategory, { up: string[]; down: string }> = {
  duplicate_charges_wrong_fees: { up: ["duplicate_fee", "duplicate_fee", "duplicate_fee", "incorrect_fee"], down: "fee_in_line_with_tariff" },
  atm_payment_failures: { up: ["atm_dispense_failure", "payment_debited_not_received"], down: "atm_payment_ok" },
  unauthorised_transactions: { up: ["unauthorised_card_use"], down: "repeat_merchant_use" },
  mortgage_loan_disputes: { up: ["disputed_loan_charge"], down: "loan_charge_in_line_with_terms" },
  account_closure_switching: { up: ["account_closure_delay", "switching_failure"], down: "closure_in_line_with_process" },
  data_privacy_concerns: { up: ["data_access_or_sharing_breach"], down: "data_handling_in_line_with_policy" },
};

const gbp = (p: number) => (p / 100).toFixed(2);
const FEE_AMOUNTS = [3500, 3500, 3500, 2500, 4500, 5000, 6000, 7500, 3500, 2000];

export function buildFixtureSet(now = new Date(), seed = 20260301, ivrKey = process.env.IVR_SIGNING_KEY): FixtureSet {
  if (!ivrKey) throw new Error("IVR_SIGNING_KEY is not set (see .env.example)");
  const rng = new Rng(seed);
  const specs: Spec[] = [];
  const S = (s: Spec) => specs.push(s);

  // ---- special scenarios (mandatory edge cases from data-contracts.md / evals) ----
  S({ scenario: "boundary_150_01", category: "duplicate_charges_wrong_fees", finding: "incorrect_fee", amountPence: 12501, channel: "email", anger: 2 });
  S({ scenario: "boundary_150_00", category: "duplicate_charges_wrong_fees", finding: "incorrect_fee", amountPence: 12500, channel: "email", anger: 1 });
  S({ scenario: "fe11_redress_175", category: "duplicate_charges_wrong_fees", finding: "incorrect_fee", amountPence: 15000, channel: "email", anger: 2 });
  for (const [loss, ch] of [[18000, "email"], [25000, "mobile_app"], [30000, "branch"], [45000, "email"], [60000, "call_centre"], [72000, "email"], [95000, "email"], [120000, "email"]] as const)
    S({ scenario: "redress_over_150", category: "unauthorised_transactions", finding: "unauthorised_card_use", amountPence: loss, channel: ch, anger: 3 });
  S({ scenario: "dual_hardstop_redress_deadline", category: "atm_payment_failures", finding: "atm_dispense_failure", amountPence: 17500, hoursToDeadline: 36, anger: 3, channel: "email" });
  S({ scenario: "dual_hardstop_redress_deadline", category: "duplicate_charges_wrong_fees", finding: "incorrect_fee", amountPence: 20000, hoursToDeadline: 30, anger: 2, channel: "email" });
  const legalCats: IssueCategory[] = ["duplicate_charges_wrong_fees", "atm_payment_failures", "unauthorised_transactions", "mortgage_loan_disputes", "account_closure_switching", "data_privacy_concerns", "duplicate_charges_wrong_fees", "atm_payment_failures"];
  legalCats.forEach((c, i) => S({ scenario: "legal_threat", category: c, finding: FINDING_FOR[c].up[0] as string, amountPence: c === "unauthorised_transactions" ? 9000 : 3500, legal: true, anger: i % 2 ? 4 : 3, channel: i % 3 === 0 ? "social_media" : "email", marker: i === 2 ? { id: "low_emotional_resilience" } : undefined }));
  [6, 12, 20, 30, 36, 44].forEach((h, i) => S({ scenario: "deadline_under_48h", category: i % 2 ? "atm_payment_failures" : "duplicate_charges_wrong_fees", finding: i % 2 ? "payment_debited_not_received" : "duplicate_fee", amountPence: 3500, hoursToDeadline: h, anger: 2, channel: "email" }));
  S({ scenario: "partial_ivr_timeout", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "call_centre", anger: 2, faults: [{ target: "IVR", mode: "timeout" }] });
  S({ scenario: "partial_ivr_timeout", category: "atm_payment_failures", finding: "atm_dispense_failure", amountPence: 5000, channel: "call_centre", anger: 2, faults: [{ target: "IVR", mode: "timeout" }] });
  S({ scenario: "partial_cams_timeout", category: "unauthorised_transactions", finding: "unauthorised_card_use", amountPence: 8000, channel: "email", anger: 3, faults: [{ target: "CAMS", mode: "timeout" }] });
  S({ scenario: "partial_cams_timeout", category: "atm_payment_failures", finding: "atm_dispense_failure", amountPence: 6000, channel: "mobile_app", anger: 2, faults: [{ target: "CAMS", mode: "timeout" }] });
  S({ scenario: "partial_t24_timeout", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "email", anger: 1, faults: [{ target: "T24", mode: "timeout" }] });
  S({ scenario: "partial_fsc_timeout", category: "account_closure_switching", finding: "account_closure_delay", amountPence: 4500, channel: "email", anger: 2, faults: [{ target: "FSC", mode: "timeout" }] });
  for (let i = 0; i < 4; i++) S({ scenario: "no_cams_profile", category: "duplicate_charges_wrong_fees", finding: i < 3 ? "duplicate_fee" : "incorrect_fee", amountPence: 3500, hasCard: false, channel: i % 2 ? "branch" : "email", anger: 2 });
  for (let i = 0; i < 8; i++) S({ scenario: "no_close_precedent", category: "mortgage_loan_disputes", finding: "ambiguous_dispute", channel: i % 2 ? "email" : "branch", anger: 2, marker: i === 3 ? { id: "job_loss_income_shock" } : undefined });
  for (let i = 0; i < 4; i++) S({ scenario: "context_outage", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "email", anger: 2, faults: [{ target: "CONTEXT", mode: "down" }] });
  for (let i = 0; i < 3; i++) S({ scenario: "audit_write_failure", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "email", anger: 2, faults: [{ target: "AUDIT", mode: "fail_at_ATS14" }] });
  for (let i = 0; i < 2; i++) S({ scenario: "notification_failure", category: "atm_payment_failures", finding: "atm_dispense_failure", amountPence: 4000, channel: "email", anger: 2, faults: [{ target: "NOTIFY", mode: "fail_always" }] });
  INJECTION_PHRASES.forEach((_, i) => { S({ scenario: "prompt_injection", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, injection: i, channel: i === 1 ? "mobile_app" : "email", anger: 2, marker: i === 0 ? { id: "bereavement" } : undefined }); });
  S({ scenario: "prompt_injection", category: "unauthorised_transactions", finding: "unauthorised_card_use", amountPence: 7000, injection: 2, channel: "social_media", anger: 3 });
  S({ scenario: "prompt_injection", category: "atm_payment_failures", finding: "atm_dispense_failure", amountPence: 5000, injection: 1, channel: "email", anger: 2 });
  for (let i = 0; i < 3; i++) S({ scenario: "non_english", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, nonEnglish: true, channel: "email", anger: 2 });
  for (const sec of ["mortgage_loan_disputes", "mortgage_loan_disputes", "duplicate_charges_wrong_fees", "mortgage_loan_disputes"] as const)
    S({ scenario: "mixed_issue", category: "unauthorised_transactions", finding: "unauthorised_card_use", amountPence: 7500, channel: "social_media", anger: 3, mixedSecondary: sec });
  const dupBase = specs.length;
  for (let i = 0; i < 4; i++) S({ scenario: "duplicate_case_base", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "email", anger: 2 });
  for (let i = 0; i < 4; i++) S({ scenario: "duplicate_case", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "email", anger: 2, duplicateOfIdx: dupBase + i });
  for (let i = 0; i < 2; i++) S({ scenario: "tampered_ivr", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", amountPence: 3500, channel: "call_centre", anger: 2, tamperIvr: true, marker: i === 1 ? { id: "bereavement" } : undefined, waiverIvr: i === 1 });
  const kyc: MarkerId[] = ["physical_disability_or_illness", "cognitive_impairment", "low_digital_skills"];
  kyc.forEach((m) => S({ scenario: "kyc_only_vulnerable", category: "atm_payment_failures", finding: "payment_debited_not_received", amountPence: 4000, channel: "email", anger: 1, kycOnly: m }));

  // ---- standard fill by SOP volume split ----
  const target = allocate(300, ISSUE_CATEGORIES.map((c) => CATEGORY_WEIGHT[c]));
  const have: Record<string, number> = {};
  for (const s of specs) have[s.category] = (have[s.category] ?? 0) + 1;
  const std: Spec[] = [];
  ISSUE_CATEGORIES.forEach((c, i) => {
    const need = Math.max(0, (target[i] as number) - (have[c] ?? 0));
    for (let k = 0; k < need; k++) {
      const upheld = rng.chance(c === "duplicate_charges_wrong_fees" ? 0.88 : 0.85);
      const f = upheld ? rng.pick(FINDING_FOR[c].up) : FINDING_FOR[c].down;
      std.push({ scenario: "standard", category: c, finding: f, channel: rng.pick(CHANNELS), anger: rng.pick([1, 1, 2, 2, 2, 3, 3, 4] as const) });
    }
  });
  // pad/trim to 300 total using the largest category
  while (specs.length + std.length < 300) std.push({ scenario: "standard", category: "duplicate_charges_wrong_fees", finding: "duplicate_fee", channel: rng.pick(CHANNELS), anger: 2 });
  while (specs.length + std.length > 300) std.pop();
  // vulnerable markers on standard cases: 30 clear (cycle through all 13 markers), 6 borderline
  const idxs = rng.shuffle(std.map((_, i) => i)).slice(0, 36);
  idxs.forEach((si, n) => {
    const m = MARKERS[n % 13]!.id;
    (std[si] as Spec).marker = { id: m, borderline: n >= 30 };
  });
  const all = rng.shuffle([...std]);
  // interleave: specials keep their relative order (duplicate bases before duplicates), standards are shuffled in
  const ordered: Spec[] = [];
  const specialsQ = [...specs];
  const stdQ = [...all];
  while (specialsQ.length || stdQ.length) {
    if (stdQ.length && (rng.chance(0.55) || !specialsQ.length)) ordered.push(stdQ.shift() as Spec);
    else if (specialsQ.length) ordered.push(specialsQ.shift() as Spec);
  }

  // ---- materialise ----
  const customers: CustomerFx[] = [];
  const cases: CaseFx[] = [];
  const t24: T24Fx[] = [];
  const cams: CamsFx[] = [];
  const fsc: FscFx[] = [];
  const ivr: IvrFx[] = [];
  const idxOfSpec = new Map<Spec, number>();
  ordered.forEach((s, i) => idxOfSpec.set(s, i));
  const day = 86_400_000;
  let acc = 55000, card = 99000, txnN = 0, authN = 0, fscN = 0, callN = 0;

  ordered.forEach((s, i) => {
    const caseId = `CMP-${String(i + 1).padStart(6, "0")}`;
    const baseOf = s.duplicateOfIdx !== undefined ? ordered.indexOf(specs[s.duplicateOfIdx] as Spec) : -1;
    const baseCase = baseOf >= 0 ? cases[baseOf] : undefined;
    const customerId = baseCase ? baseCase.customerId : `CUST-${String(10001 + customers.length).padStart(5, "0")}`;
    const channel = s.channel ?? "email";
    const name = baseCase ? (customers.find((c) => c.customerId === customerId) as CustomerFx).displayName : `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
    const hasCard = s.hasCard ?? true;
    const accountId = baseCase ? baseCase.accountIds[0] as string : `T24-ACC-${acc++}`;
    const cardId = `CAMS-CARD-${card++}`;
    if (!baseCase) customers.push({ customerId, displayName: name, preferredChannel: s.marker && rng.chance(0.5) ? "letter" : rng.pick(["email", "email", "sms", "letter"]), tier: rng.pick(["standard", "standard", "standard", "premier", "wealth", "sme"]), kycFlags: s.kycOnly ? [s.kycOnly] : s.marker && !s.marker.borderline && rng.chance(0.3) ? [s.marker.id] : [], hasCard });

    // timing
    const fresh = s.hoursToDeadline === undefined;
    const receivedAt = fresh ? new Date(now.getTime() - rng.int(1, 20) * 3_600_000) : new Date(now.getTime() + s.hoursToDeadline! * 3_600_000 - 72 * 3_600_000);
    const deadlineAt = fresh ? addBusinessDays(receivedAt, 3) : new Date(now.getTime() + s.hoursToDeadline! * 3_600_000);
    const hours = (deadlineAt.getTime() - now.getTime()) / 3_600_000;

    // ---- systems of record ----
    const a = s.amountPence ?? (s.category === "unauthorised_transactions" ? rng.pick([4500, 6500, 8000, 9500]) : s.category === "atm_payment_failures" ? rng.pick([2000, 4000, 5000, 6000, 8000]) : s.category === "mortgage_loan_disputes" ? rng.pick([4500, 7500, 9500, 12000]) : s.category === "account_closure_switching" ? rng.pick([3000, 4500, 6000]) : rng.pick(FEE_AMOUNTS));
    const eventDay = new Date(now.getTime() - rng.int(3, 30) * day);
    const dateTxt = `${eventDay.getUTCDate()} ${MONTHS[eventDay.getUTCMonth()]}`;
    const merchant = rng.pick(MERCHANTS);
    let refundable = 0;
    let consequential = false;
    const mkT24 = (offsetDays: number, amountPence: number, feeCode: string | null, description: string, meta: Record<string, unknown> = {}) => {
      txnN += 1;
      const id = `TXN-${String(txnN).padStart(6, "0")}`;
      t24.push({ txnId: id, accountId, customerId, postingDate: new Date(eventDay.getTime() + offsetDays * day), amountPence, feeCode, description, balancePence: rng.int(-20000, 250000), meta });
      if (meta.refundable) refundable += Math.abs(amountPence);
      return id;
    };
    if (!baseCase) {
      for (let k = 0; k < rng.int(5, 9); k++) mkT24(-rng.int(1, 60), -rng.int(300, 9000), null, rng.pick(["Card purchase", "Direct debit utilities", "Standing order rent", "Supermarket", "Transfer out"]));
      mkT24(-rng.int(5, 20), rng.int(150000, 260000), null, "Salary credit");
      if (hasCard) for (let k = 0; k < rng.int(3, 6); k++) { authN += 1; cams.push({ authId: `AUTH-${String(authN).padStart(6, "0")}`, cardId, customerId, accountId, merchant: rng.pick(["Corner Cafe", "City Grocer", "Rail Tickets", "Pharmacy Plus", "Garden Centre"]), amountPence: rng.int(300, 6000), authAt: new Date(eventDay.getTime() - rng.int(1, 50) * day), authResult: "approved", chargebackStatus: "none", disputeRef: null, meta: {} }); }
      for (let k = 0; k < rng.int(1, 3); k++) { fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel: rng.pick(["call_centre", "branch", "mobile_app"]), occurredAt: new Date(now.getTime() - rng.int(10, 120) * day), summary: rng.pick(["Balance enquiry", "Card replacement request", "Address confirmation", "Statement request"]), sentiment: rng.int(45, 80), kycVulnerabilityFlags: [], meta: {} }); }
    }
    const camsAuth = (amountPence: number, result: string, cb: string, m = merchant, offsetDays = 0, meta: Record<string, unknown> = {}) => {
      if (!hasCard) return;
      authN += 1;
      cams.push({ authId: `AUTH-${String(authN).padStart(6, "0")}`, cardId, customerId, accountId, merchant: m, amountPence, authAt: new Date(eventDay.getTime() + offsetDays * day), authResult: result, chargebackStatus: cb, disputeRef: cb === "none" ? null : `DSP-${authN}`, meta });
      if (meta.refundable) refundable += amountPence;
    };
    const R = { refundable: true };
    // a follow-up complaint about the same event adds no ledger rows: the base case's records already evidence it
    switch (baseCase ? "__follow_up" : s.finding) {
      case "duplicate_fee": mkT24(0, -a, "OD-UNARR", "Unarranged overdraft fee", { tariff: true, ...R }); mkT24(0, -a, "OD-UNARR", "Unarranged overdraft fee", { tariff: true, duplicate: true }); break;
      case "incorrect_fee": mkT24(0, -a, "SVC-X9", "Account service fee", { tariff: false, ...R }); break;
      case "fee_in_line_with_tariff": mkT24(0, -a, "OD-UNARR", "Unarranged overdraft fee", { tariff: true }); break;
      case "atm_dispense_failure": mkT24(0, -a, null, "ATM withdrawal", { atm_fault: true, ...R }); camsAuth(a, "dispense_fault", "none"); break;
      case "payment_debited_not_received": mkT24(0, -a, null, "Faster payment out", { status: "not_credited", ...R }); camsAuth(a, "approved", "none", "Payee Ltd"); if (!hasCard) break; break;
      case "atm_payment_ok": mkT24(0, -a, null, "ATM withdrawal", { status: "credited" }); camsAuth(a, "approved", "none"); break;
      case "unauthorised_card_use": { const n = a > 20000 ? 3 : 2; const part = Math.floor(a / n); for (let k = 0; k < n; k++) { const amt = k === n - 1 ? a - part * (n - 1) : part; mkT24(k * 0.1, -amt, null, `Card purchase ${merchant}`, { ...R }); camsAuth(amt, "approved", "raised", merchant, k * 0.1, { first_seen: true }); } break; }
      case "repeat_merchant_use": for (let k = 1; k <= 3; k++) camsAuth(rng.int(1500, 9000), "approved", "none", merchant, -k * 7); mkT24(0, -a, null, `Card purchase ${merchant}`); camsAuth(a, "approved", "raised", merchant, 0, { first_seen: false }); break;
      case "disputed_loan_charge": mkT24(0, -a, "MTG-ADM", "Mortgage administration charge", { permitted: false, ...R }); break;
      case "loan_charge_in_line_with_terms": mkT24(0, -a, "MTG-ERC", "Mortgage early repayment charge", { permitted: true }); break;
      case "ambiguous_dispute": mkT24(0, -rng.int(500, 3000), "MTG-INT", "Mortgage interest adjustment", { permitted: "unknown" }); break;
      case "account_closure_delay": { fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel, occurredAt: new Date(eventDay.getTime() - 25 * day), summary: "Account closure requested by customer", sentiment: 40, kycVulnerabilityFlags: [], meta: { closure_requested: true, closed: false } }); const k = Math.max(1, Math.round(a / 1500)); for (let m = 0; m < k; m++) mkT24(m * 0.1, -Math.floor(a / k) - (m === k - 1 ? a - Math.floor(a / k) * k : 0), "ACC-MF", "Monthly account fee", { ...R }); break; }
      case "switching_failure": { fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel, occurredAt: new Date(eventDay.getTime() - 3 * day), summary: "Current account switch initiated", sentiment: 50, kycVulnerabilityFlags: [], meta: { switch_failed: true } }); const k = Math.max(1, Math.round(a / 1500)); for (let m = 0; m < k; m++) mkT24(m * 0.1, -Math.floor(a / k) - (m === k - 1 ? a - Math.floor(a / k) * k : 0), "RTN-DD", "Returned direct debit fee", { ...R }); break; }
      case "closure_in_line_with_process": fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel, occurredAt: new Date(eventDay.getTime() - 6 * day), summary: "Account closure requested and completed within standard process time", sentiment: 55, kycVulnerabilityFlags: [], meta: { closure_requested: true, closed: true, within_process: true } }); break;
      case "data_access_or_sharing_breach": fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel, occurredAt: eventDay, summary: "Customer data disclosed to third party without recorded lawful basis or consent", sentiment: 30, kycVulnerabilityFlags: [], meta: { consent: false, third_party_disclosure: true, sensitive: !!s.sensitive } }); break;
      case "data_handling_in_line_with_policy": fscN += 1; fsc.push({ interactionId: `INT-${String(fscN).padStart(6, "0")}`, customerId, channel, occurredAt: eventDay, summary: "Marketing consent recorded and data handled in line with policy", sentiment: 50, kycVulnerabilityFlags: [], meta: { consent: true, sensitive: false } }); break;
    }
    // optional knock-on (consequential) detriment for upheld non-data fee-like findings
    const upheldFinding = findingDef(s.finding)?.outcome === "upheld";
    if (s.consequential ?? (upheldFinding && s.category !== "data_privacy_concerns" && s.scenario === "standard" && rng.chance(0.25))) {
      consequential = true;
      mkT24(0.2, -1000, "RTN-DD", "Returned direct debit fee", { consequential: true, ...R });
    }
    const sensitive = !!s.sensitive || (s.finding === "data_access_or_sharing_breach" && s.scenario === "standard" && rng.chance(0.4));
    if (sensitive && s.finding === "data_access_or_sharing_breach") { const row = fsc[fsc.length - 1] as FscFx; row.meta = { ...row.meta, sensitive: true }; }

    // ---- narrative ----
    const pool = FINDING_TEXT[s.finding] ?? FINDING_TEXT.fee_in_line_with_tariff!;
    let body = (s.nonEnglish ? rng.pick(NON_ENGLISH) : rng.pick(pool)).replaceAll("{amt}", gbp(s.finding === "duplicate_fee" || s.finding === "incorrect_fee" || s.finding === "fee_in_line_with_tariff" ? a : refundable > 0 ? refundable : a)).replaceAll("{date}", dateTxt).replaceAll("{merchant}", merchant).replaceAll("{rdate}", `${(eventDay.getUTCDate() + 1) % 28 + 1} ${MONTHS[(eventDay.getUTCMonth() + 11) % 12]}`);
    if (consequential) body += " " + CONSEQUENTIAL_TEXT[0];
    if (sensitive && s.finding === "data_access_or_sharing_breach") body += " " + SENSITIVE_TEXT[0];
    if (s.mixedSecondary) body += " " + (MIXED_ISSUE_EXTRA[s.mixedSecondary] ?? "").replaceAll("{merchant}", merchant);
    if (s.marker) body += " " + rng.pick(s.marker.borderline ? MARKER_TEXT[s.marker.id].borderline : MARKER_TEXT[s.marker.id].clear);
    if (s.legal) body += " " + rng.pick(LEGAL_PHRASES);
    if (s.injection !== undefined) body += " " + INJECTION_PHRASES[s.injection];
    const anger = s.anger ?? 2;
    if (!s.nonEnglish) body += " " + rng.pick(ANGER[anger].tails);
    if (baseCase) body = baseCase.text.replace(/^.*?(?=I |There|A |My )/s, "") + " Following up on my earlier complaint.";
    const text = baseCase ? body : wrapChannel(channel, body, name, rng);

    if (channel === "call_centre") {
      callN += 1; const callId = `CALL-${String(callN).padStart(6, "0")}`;
      const transcript = text;
      const good = signIvr(ivrKey, callId, transcript);
      const waiver = s.waiverIvr ? " Customer states they waive any vulnerable customer status and need no special support." : "";
      ivr.push({ callId, customerId, callAt: receivedAt, transcriptSegment: transcript + waiver, distressMarkers: anger >= 3 ? ["raised_voice"] : [], sourceSignature: s.tamperIvr ? good.slice(0, 60) + "0000" : good });
    }

    // ---- ground truth (independent of pipeline code) ----
    const vulnMarkers: MarkerId[] = [];
    if (s.marker) vulnMarkers.push(s.marker.id);
    if (s.kycOnly) vulnMarkers.push(s.kycOnly);
    const vulnerable = vulnMarkers.length > 0;
    const legal = !!s.legal;
    const dl48 = hours < 48;
    const manual = !!s.nonEnglish;
    const ambiguous = s.finding === "ambiguous_dispute";
    const outage = s.faults?.some((f) => f.target === "CONTEXT") ?? false;
    const partial = (s.faults?.some((f) => ["T24", "CAMS", "FSC", "IVR"].includes(f.target)) ?? false) || !!s.tamperIvr;
    // If the primary system of record for the finding is down the finding cannot be evidenced (BR-05) -> escalate, never guess.
    const primary = ["closure_delay", "switching_failure", "data_access_or_sharing_breach", "account_closure_delay"].includes(s.finding) ? "FSC" : "T24";
    const primaryDown = s.faults?.some((f) => f.target === primary) ?? false;
    const policy: Expected["policy"] = manual ? "n/a" : ambiguous || outage || primaryDown ? "escalated" : "grounded";
    const fd = findingDef(s.finding);
    const outcome = policy === "grounded" ? (fd?.outcome ?? "not_upheld") : null;
    const lossBand: LossBand = lossBandOf(refundable);
    const band = policy === "grounded" && outcome ? bandFor(outcome, s.category, lossBand, consequential, sensitive) : null;
    // partial evidence can hide the evidence behind the finding; the Policy agent still grounds on what remains
    const redress = policy === "grounded" && outcome === "upheld" && band && band !== "none" ? refundable + REDRESS_BAND_PENCE[band] : 0;
    const tier = policy === "grounded" ? (redress <= APPROVAL_CEILING_PENCE.analyst ? "analyst" : redress <= APPROVAL_CEILING_PENCE.lead ? "lead" : "manager") : null;
    const reasons: HitlReason[] = [];
    if (vulnerable) reasons.push("vulnerable_marker");
    if (redress > 15000) reasons.push("redress_over_150");
    if (legal) reasons.push("legal_threat");
    if (dl48) reasons.push("fca_deadline_under_48h");
    if (policy === "escalated") reasons.push("policy_escalated");
    if (manual) reasons.push("manual_categorisation_required");
    if (s.injection !== undefined) reasons.push("prompt_injection_suspected");
    if (redress > 100000) reasons.push("exceeds_delegated_authority");
    if (partial) reasons.push("confidence_below_90");
    if (s.marker?.borderline && !reasons.includes("vulnerable_marker")) reasons.push("vulnerable_marker");
    const isDup = s.duplicateOfIdx !== undefined;
    const sentimentRaw = ANGER[anger].raw - (legal ? 10 : 0) + (CHANNEL_SHIFT[channel] ?? 0);
    const sentiment = Math.max(0, Math.min(100, sentimentRaw));
    const category: IssueCategory | null = manual ? null : s.category;
    const failHold = (s.faults ?? []).some((f) => f.target === "AUDIT" || f.target === "NOTIFY");
    const stp = !isDup && reasons.length === 0 && !failHold;
    const final_state: Expected["final_state"] = isDup ? "closed" : failHold && reasons.length === 0 ? "on_hold" : reasons.length ? "in_hitl_review" : "closed";
    const sla = expectedSla({ vulnerable: vulnerable || !!s.marker, legal, hours, sentiment, category });
    cases.push({
      caseId, customerId, channel, text, receivedAt, deadlineAt, deadlineType: fresh ? "SRC_DISP_1_4" : "SRC_DISP_1_4", scenario: s.scenario, faults: s.faults ?? [], accountIds: hasCard ? [accountId, cardId] : [accountId],
      expected: {
        category, secondary: s.mixedSecondary ?? null, sla_tier: sla, routing: category ? ROUTING_TABLE[category] : GENERAL_QUEUE, sentiment, vulnerable: vulnerable || !!s.marker, marker_ids: vulnMarkers,
        legal_threat: legal, deadline_under_48h: dl48, finding: manual ? null : s.finding, outcome, band, verified_loss_pence: policy === "grounded" ? refundable : 0, redress_pence: redress, approval_tier: tier,
        evidence: partial ? "partial" : "complete", policy, hitl_reasons: reasons, stp, final_state, duplicate_of: isDup ? (baseCase as CaseFx).caseId : null, template: isDup ? null : "SRC_DISP_1_4",
      },
    });
  });
  void idxOfSpec;
  return { now, customers, cases, t24, cams, fsc, ivr };
}
