// Context Studio fixture: FCA DISP / Consumer Duty rule base + precedent corpus.
// NOTE: rule ids and wording are illustrative paraphrases for the capstone (see integration-decisions.md,
// "seed a representative FCA DISP rule + precedent fixture"). They are not authoritative FCA Handbook text.
import { detrimentTokens, lossBandOf, type IssueCategory, type LossBand, type RedressBand } from "../domain.js";
import { Rng } from "./rng.js";

export { detrimentTokens, lossBandOf, type LossBand };

export interface RuleFixture {
  nodeId: string;
  title: string;
  text: string;
  topics: string[]; // issue categories or "general"
}

export const DISP_RULES: RuleFixture[] = [
  { nodeId: "DISP 1.3.1", title: "Complaint handling procedures", text: "A firm must have effective and transparent procedures for the reasonable and prompt handling of complaints.", topics: ["general"] },
  { nodeId: "DISP 1.4.1", title: "Investigate and assess fairly", text: "A firm must investigate a complaint competently, diligently and impartially, and assess it fairly, consistently and promptly, taking into account all relevant evidence.", topics: ["general"] },
  { nodeId: "DISP 1.4.3", title: "Redress where the complaint is upheld", text: "Where a complaint is upheld the firm should offer appropriate redress and, where appropriate, remedy the consequences of the error, including consequential loss.", topics: ["general"] },
  { nodeId: "DISP 1.4.4", title: "Summary resolution communication (SRC)", text: "A complaint resolved by close of the third business day after receipt may be closed with a summary resolution communication that includes the Financial Ombudsman Service referral wording.", topics: ["general"] },
  { nodeId: "DISP 1.6.1", title: "Final response content", text: "A final response must accept the complaint and offer redress, offer redress without accepting, or reject the complaint, and must give reasons and explain the right to refer the complaint to the Financial Ombudsman Service.", topics: ["general"] },
  { nodeId: "DISP 1.6.2", title: "Final response within eight weeks", text: "A firm must send a final response, or explain why it cannot yet do so, within eight weeks of receiving the complaint.", topics: ["general"] },
  { nodeId: "DISP 1.6.4", title: "Ombudsman referral rights", text: "The final response must enclose the Financial Ombudsman Service explanatory leaflet and state the six-month time limit for referral.", topics: ["general"] },
  { nodeId: "PRIN 2A.5", title: "Consumer understanding", text: "Communications must be clear, fair and not misleading and support the consumer's ability to make decisions; tone and format must be adjusted for customers with characteristics of vulnerability.", topics: ["general"] },
  { nodeId: "PRIN 2A.6", title: "Consumer support", text: "Firms must provide support that meets the needs of retail customers, including those with characteristics of vulnerability, throughout the customer journey, and must not create unreasonable barriers to resolving complaints.", topics: ["general"] },
  { nodeId: "PRIN 2A.4", title: "Price and value", text: "Fees and charges must bear a reasonable relationship to the benefits of the product; duplicate or untariffed charges are not fair value and must be refunded.", topics: ["duplicate_charges_wrong_fees", "account_closure_switching"] },
  { nodeId: "PSR 76", title: "Refund of unauthorised payments", text: "Where a payment transaction is not authorised by the payer, the payment service provider must refund the amount of the unauthorised transaction promptly and restore the account to the state it would have been in.", topics: ["unauthorised_transactions"] },
  { nodeId: "PSR 91", title: "Non-executed or defective payment transactions", text: "Where a payment is not executed or is executed defectively, the provider must without undue delay refund the amount and any charges or interest incurred as a consequence.", topics: ["atm_payment_failures"] },
  { nodeId: "MCOB 12.3", title: "Charges on mortgage contracts", text: "A mortgage lender may only apply early repayment and administration charges where they are permitted by the contract terms, and must treat customers in financial difficulty with forbearance.", topics: ["mortgage_loan_disputes"] },
  { nodeId: "DISP 1.4.5", title: "Account closure and switching", text: "Where a firm delays closing an account or fails to complete a switch it must put the customer back in the position they would have been in, including refunding fees charged during the delay.", topics: ["account_closure_switching"] },
  { nodeId: "PRIN 2A.7", title: "Data handling and customer outcomes", text: "Personal data must be handled lawfully; disclosure to a third party without a recorded lawful basis or consent is a failure that may warrant compensation for distress and inconvenience.", topics: ["data_privacy_concerns"] },
];

export interface FindingDef {
  finding: string;
  category: IssueCategory;
  outcome: "upheld" | "not_upheld";
  weight: number; // relative share within (category, outcome)
  rules: string[];
  phrase: string;
}

/** Mirrors agn2-evidence.schema.json Finding.type (excluding ambiguous_dispute / no_anomaly, which have no precedent). */
export const FINDINGS: FindingDef[] = [
  { finding: "duplicate_fee", category: "duplicate_charges_wrong_fees", outcome: "upheld", weight: 5, rules: ["DISP 1.4.3", "PRIN 2A.4"], phrase: "the same fee was applied twice to the account on one day" },
  { finding: "incorrect_fee", category: "duplicate_charges_wrong_fees", outcome: "upheld", weight: 3, rules: ["DISP 1.4.3", "PRIN 2A.4"], phrase: "a fee was applied that did not match the published tariff" },
  { finding: "fee_in_line_with_tariff", category: "duplicate_charges_wrong_fees", outcome: "not_upheld", weight: 1, rules: ["DISP 1.4.1", "PRIN 2A.4"], phrase: "the single fee matched the published tariff and had been notified" },
  { finding: "atm_dispense_failure", category: "atm_payment_failures", outcome: "upheld", weight: 5, rules: ["PSR 91", "DISP 1.4.3"], phrase: "the ATM debited the account but failed to dispense the cash" },
  { finding: "payment_debited_not_received", category: "atm_payment_failures", outcome: "upheld", weight: 4, rules: ["PSR 91", "DISP 1.4.3"], phrase: "a payment left the account but was never credited to the payee" },
  { finding: "atm_payment_ok", category: "atm_payment_failures", outcome: "not_upheld", weight: 1, rules: ["DISP 1.4.1", "PSR 91"], phrase: "the cash was dispensed or the payment was credited as instructed" },
  { finding: "unauthorised_card_use", category: "unauthorised_transactions", outcome: "upheld", weight: 1, rules: ["PSR 76", "DISP 1.4.3"], phrase: "card transactions at unfamiliar merchants were not authorised by the customer" },
  { finding: "repeat_merchant_use", category: "unauthorised_transactions", outcome: "not_upheld", weight: 1, rules: ["PSR 76", "DISP 1.4.1"], phrase: "the disputed merchant had been used repeatedly by the customer before" },
  { finding: "disputed_loan_charge", category: "mortgage_loan_disputes", outcome: "upheld", weight: 1, rules: ["MCOB 12.3", "DISP 1.4.3"], phrase: "a mortgage charge was applied outside the period permitted by the contract terms" },
  { finding: "loan_charge_in_line_with_terms", category: "mortgage_loan_disputes", outcome: "not_upheld", weight: 1, rules: ["MCOB 12.3", "DISP 1.4.1"], phrase: "the mortgage charge was permitted by the contract terms" },
  { finding: "account_closure_delay", category: "account_closure_switching", outcome: "upheld", weight: 3, rules: ["DISP 1.4.5", "DISP 1.4.3"], phrase: "closure of the account was delayed beyond seven days after the request" },
  { finding: "switching_failure", category: "account_closure_switching", outcome: "upheld", weight: 2, rules: ["DISP 1.4.5", "DISP 1.4.3"], phrase: "the account switch failed and direct debits were missed" },
  { finding: "closure_in_line_with_process", category: "account_closure_switching", outcome: "not_upheld", weight: 1, rules: ["DISP 1.4.5", "DISP 1.4.1"], phrase: "the account was closed within the standard process time" },
  { finding: "data_access_or_sharing_breach", category: "data_privacy_concerns", outcome: "upheld", weight: 1, rules: ["PRIN 2A.7", "DISP 1.4.3"], phrase: "personal data was shared with a third party without a recorded lawful basis" },
  { finding: "data_handling_in_line_with_policy", category: "data_privacy_concerns", outcome: "not_upheld", weight: 1, rules: ["PRIN 2A.7", "DISP 1.4.1"], phrase: "data handling followed policy and consent was recorded" },
];

export const findingDef = (finding: string): FindingDef | undefined => FINDINGS.find((f) => f.finding === finding);

/** Policy truth shared by the corpus and the evaluation ground truth. */
export function bandFor(outcome: "upheld" | "not_upheld", category: IssueCategory, loss: LossBand, consequential: boolean, sensitive: boolean): RedressBand | "none" {
  if (outcome === "not_upheld") return "none";
  if (category === "data_privacy_concerns") return sensitive ? "moderate" : "minor";
  if (loss === "high") return "severe";
  if (consequential || loss === "mid") return "moderate";
  return "minor";
}

export function precedentSummary(f: FindingDef, loss: LossBand, consequential: boolean, sensitive: boolean): string {
  return `Finding ${f.finding}: ${f.phrase}. ${detrimentTokens(loss, consequential, sensitive)}. Category ${f.category}. Outcome ${f.outcome}.`;
}

export interface PrecedentFixture {
  nodeId: string;
  issueCategory: IssueCategory;
  outcome: "upheld" | "not_upheld";
  redressBand: RedressBand | "none";
  finding: string;
  summary: string;
  ruleIds: string[];
}

const CAT_SHARE: Record<IssueCategory, number> = {
  duplicate_charges_wrong_fees: 0.28,
  atm_payment_failures: 0.22,
  unauthorised_transactions: 0.18,
  mortgage_loan_disputes: 0.15,
  account_closure_switching: 0.1,
  data_privacy_concerns: 0.07,
};

/** Largest-remainder allocation so counts sum exactly to total. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (w / sum) * total);
  const base = raw.map(Math.floor);
  let rest = total - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f);
  for (const o of order) {
    if (rest <= 0) break;
    base[o.i] = (base[o.i] as number) + 1;
    rest -= 1;
  }
  return base;
}

const STEP: RedressBand[] = ["minor", "moderate", "severe"];

function lossFor(rng: Rng, f: FindingDef): LossBand {
  if (f.category === "data_privacy_concerns") return "none";
  if (f.outcome === "not_upheld") return rng.pick(["low", "low", "mid"] as const);
  switch (f.category) {
    case "unauthorised_transactions":
      return rng.pick(["low", "mid", "mid", "high"] as const);
    case "mortgage_loan_disputes":
      return rng.pick(["mid", "mid", "high", "low"] as const);
    case "atm_payment_failures":
      return rng.pick(["low", "low", "low", "mid"] as const);
    default:
      return rng.pick(["low", "low", "low", "low", "mid"] as const);
  }
}

/** 2,400 upheld + 240 not-upheld reference precedents, deterministic. */
export function buildPrecedents(rng: Rng, upheldTotal = 2400, notUpheldTotal = 240): PrecedentFixture[] {
  const out: PrecedentFixture[] = [];
  let n = 0;
  const cats = Object.keys(CAT_SHARE) as IssueCategory[];
  for (const [outcome, total] of [["upheld", upheldTotal], ["not_upheld", notUpheldTotal]] as const) {
    const defs = FINDINGS.filter((f) => f.outcome === outcome);
    const catCounts = allocate(total, cats.map((c) => (defs.some((d) => d.category === c) ? CAT_SHARE[c] : 0)));
    cats.forEach((cat, ci) => {
      const inCat = defs.filter((d) => d.category === cat);
      if (!inCat.length) return;
      const counts = allocate(catCounts[ci] as number, inCat.map((d) => d.weight));
      inCat.forEach((d, di) => {
        for (let i = 0; i < (counts[di] as number); i++) {
          const sensitive = d.category === "data_privacy_concerns" ? rng.chance(0.4) : false;
          const consequential = d.outcome === "upheld" && d.category !== "data_privacy_concerns" ? rng.chance(0.3) : false;
          const loss = lossFor(rng, d);
          let band = bandFor(d.outcome, d.category, loss, consequential, sensitive);
          // 4% historical inconsistency: the band drifts one step (real corpora are messy).
          if (band !== "none" && rng.chance(0.04)) {
            const idx = STEP.indexOf(band);
            band = STEP[Math.min(2, Math.max(0, idx + (rng.chance(0.5) ? 1 : -1)))] as RedressBand;
          }
          n += 1;
          out.push({ nodeId: `PREC-${String(n).padStart(5, "0")}`, issueCategory: d.category, outcome: d.outcome, redressBand: band, finding: d.finding, summary: precedentSummary(d, loss, consequential, sensitive), ruleIds: d.rules });
        }
      });
    });
  }
  return out;
}
