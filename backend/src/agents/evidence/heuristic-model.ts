// Deterministic ATS9 reconcile provider (default LLM_PROVIDER=heuristic). Reads the masked record sets returned by TOL1 and
// proposes findings. It can only reference records that exist; the agent re-checks that (contract + semantic check) and
// computes money in code, so a different provider (LLM) can replace this without being able to invent evidence.
import type { SourceSystem } from "@clearview/db/domain";
import type { EvidenceModel, EvidenceRecord, Finding, FindingType, ReconcileInput, ReconcileOutput } from "./types.js";

type Meta = Record<string, unknown>;
const meta = (r: EvidenceRecord): Meta => ((r.payload.meta as Meta | undefined) ?? {});
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const ref = (r: EvidenceRecord): { source_system: SourceSystem; record_id: string } => ({ source_system: r.source_system, record_id: r.record_id });
const pounds = (pence: number): string => `Â£${(pence / 100).toFixed(2)}`;
const absAmount = (r: EvidenceRecord): number => Math.abs(num(r.payload.amount_pence));
const isRefundable = (r: EvidenceRecord): boolean => meta(r).refundable === true;
const sumRefundable = (rs: EvidenceRecord[]): number => rs.filter(isRefundable).reduce((s, r) => s + absAmount(r), 0);
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

function finding(type: FindingType, summary: string, refs: EvidenceRecord[], amount?: number, refundable?: number): Finding {
  const seen = new Set<string>();
  const record_refs = refs.map(ref).filter((r) => (seen.has(`${r.source_system}:${r.record_id}`) ? false : (seen.add(`${r.source_system}:${r.record_id}`), true)));
  return { type, summary: summary.slice(0, 400), record_refs, ...(amount !== undefined ? { amount_pence: amount } : {}), ...(refundable !== undefined ? { refundable_pence: refundable } : {}) };
}

/** Consequential knock-on charges (e.g. returned direct debit fees) join the first upheld finding's refs. */
function withConsequential(f: Finding, t24: EvidenceRecord[]): Finding {
  const cons = t24.filter((r) => meta(r).consequential === true && isRefundable(r));
  if (!cons.length) return f;
  const extra = sumRefundable(cons);
  return { ...f, record_refs: [...f.record_refs, ...cons.map(ref)], refundable_pence: (f.refundable_pence ?? 0) + extra, summary: `${f.summary} Plus ${pounds(extra)} consequential charges.`.slice(0, 400) };
}

export class HeuristicEvidenceModel implements EvidenceModel {
  readonly name = "heuristic";

  async reconcile(input: ReconcileInput): Promise<ReconcileOutput> {
    const by = (s: SourceSystem): EvidenceRecord[] => input.records.filter((r) => r.source_system === s);
    const t24 = by("T24").filter((r) => meta(r).consequential !== true);
    const t24All = by("T24");
    const cams = by("CAMS");
    const fsc = by("FSC");
    let f: Finding | undefined;
    const conflicts: string[] = [];

    switch (input.category) {
      case "duplicate_charges_wrong_fees": {
        const dup = t24.find((r) => meta(r).duplicate === true);
        const wrong = t24.find((r) => str(r.payload.fee_code) !== "" && meta(r).tariff === false);
        const ok = t24.find((r) => str(r.payload.fee_code) !== "" && meta(r).tariff === true);
        if (dup) {
          const pair = t24.filter((r) => str(r.payload.fee_code) === str(dup.payload.fee_code) && r.payload.amount_pence === dup.payload.amount_pence);
          f = withConsequential(finding("duplicate_fee", `Fee ${str(dup.payload.fee_code)} of ${pounds(absAmount(dup))} was charged twice on the same day.`, pair, absAmount(dup), sumRefundable(pair)), t24All);
        } else if (wrong) f = withConsequential(finding("incorrect_fee", `Fee ${str(wrong.payload.fee_code)} of ${pounds(absAmount(wrong))} does not match the published tariff.`, [wrong], absAmount(wrong), sumRefundable([wrong])), t24All);
        else if (ok) f = finding("fee_in_line_with_tariff", `A single ${str(ok.payload.fee_code)} fee of ${pounds(absAmount(ok))} matches the tariff.`, [ok], absAmount(ok), 0);
        break;
      }
      case "atm_payment_failures": {
        const atm = t24.find((r) => meta(r).atm_fault === true);
        const notCredited = t24.find((r) => meta(r).status === "not_credited");
        const credited = t24.find((r) => meta(r).status === "credited");
        if (atm) {
          const fault = cams.filter((r) => str(r.payload.auth_result) === "dispense_fault");
          f = withConsequential(finding("atm_dispense_failure", `ATM debited ${pounds(absAmount(atm))} but the dispense failed${fault.length ? " (CAMS dispense_fault confirmed)" : ""}.`, [atm, ...fault], absAmount(atm), sumRefundable([atm])), t24All);
        } else if (notCredited) f = withConsequential(finding("payment_debited_not_received", `Payment of ${pounds(absAmount(notCredited))} was debited but never credited to the payee.`, [notCredited], absAmount(notCredited), sumRefundable([notCredited])), t24All);
        else if (credited) f = finding("atm_payment_ok", `The ${pounds(absAmount(credited))} transaction completed and was credited as instructed.`, [credited, ...cams.filter((r) => str(r.payload.auth_result) === "approved").slice(-1)], absAmount(credited), 0);
        break;
      }
      case "unauthorised_transactions": {
        const disputed = cams.filter((r) => str(r.payload.chargeback_status) !== "none");
        const purchases = t24.filter((r) => /^Card purchase \S/.test(str(r.payload.description)));
        if (disputed.length) {
          // CAMS carries a first-seen-merchant flag; fall back to scanning earlier approved uses of the same merchant.
          const repeat = disputed.filter((d) => (typeof meta(d).first_seen === "boolean" ? meta(d).first_seen === false : cams.some((p) => p.record_id !== d.record_id && str(p.payload.merchant) === str(d.payload.merchant) && str(p.payload.chargeback_status) === "none" && p.event_timestamp < d.event_timestamp)));
          if (repeat.length === disputed.length) {
            const prior = cams.filter((p) => str(p.payload.merchant) === str(disputed[0]?.payload.merchant) && str(p.payload.chargeback_status) === "none");
            f = finding("repeat_merchant_use", `The disputed merchant had ${prior.length} earlier approved card use(s) by the customer, so the transaction is consistent with prior use.`, [...disputed, ...prior], disputed.reduce((s, r) => s + absAmount(r), 0), 0);
          } else {
            const refunds = purchases.filter(isRefundable);
            f = withConsequential(finding("unauthorised_card_use", `${disputed.length} card transaction(s) at merchants not previously used were disputed; ${pounds(sumRefundable(refunds))} is refundable.`, [...disputed, ...refunds], disputed.reduce((s, r) => s + absAmount(r), 0), sumRefundable(refunds)), t24All);
          }
        } else if (purchases.length) {
          // CAMS unavailable: only the ledger remains. The ledger flags refundable card purchases; confidence is lowered by the agent.
          const refunds = purchases.filter(isRefundable);
          if (refunds.length) {
            f = withConsequential(finding("unauthorised_card_use", `Ledger shows ${refunds.length} refundable card purchase(s) totalling ${pounds(sumRefundable(refunds))}; card-system authorisation data was not available to corroborate.`, refunds, sumRefundable(refunds), sumRefundable(refunds)), t24All);
          }
        }
        break;
      }
      case "mortgage_loan_disputes": {
        const m = t24.find((r) => /^MTG-/.test(str(r.payload.fee_code)));
        if (m) {
          const permitted = meta(m).permitted;
          if (permitted === false) f = withConsequential(finding("disputed_loan_charge", `Mortgage charge ${str(m.payload.fee_code)} of ${pounds(absAmount(m))} is not permitted by the contract terms.`, [m], absAmount(m), sumRefundable([m])), t24All);
          else if (permitted === true) f = finding("loan_charge_in_line_with_terms", `Mortgage charge ${str(m.payload.fee_code)} is permitted by the contract terms.`, [m], absAmount(m), 0);
          else f = finding("ambiguous_dispute", `Mortgage item ${str(m.payload.fee_code)} cannot be determined from the contract terms held; human review needed.`, [m], absAmount(m), 0);
        }
        break;
      }
      case "account_closure_switching": {
        const delay = fsc.find((r) => meta(r).closure_requested === true && meta(r).closed === false);
        const failed = fsc.find((r) => meta(r).switch_failed === true);
        const done = fsc.find((r) => meta(r).closed === true && meta(r).within_process === true);
        const fees = t24.filter((r) => (str(r.payload.fee_code) === "ACC-MF" || str(r.payload.fee_code) === "RTN-DD") && isRefundable(r));
        if (delay) f = withConsequential(finding("account_closure_delay", `Account closure requested but not completed; ${pounds(sumRefundable(fees))} of fees charged during the delay.`, [delay, ...fees], sumRefundable(fees), sumRefundable(fees)), t24All);
        else if (failed) f = withConsequential(finding("switching_failure", `Account switch failed; ${pounds(sumRefundable(fees))} of returned direct debit fees resulted.`, [failed, ...fees], sumRefundable(fees), sumRefundable(fees)), t24All);
        else if (done) f = finding("closure_in_line_with_process", "Closure was completed within the standard process time.", [done], 0, 0);
        break;
      }
      case "data_privacy_concerns": {
        const breach = fsc.find((r) => meta(r).consent === false && meta(r).third_party_disclosure === true);
        const ok = fsc.find((r) => meta(r).consent === true);
        if (breach) f = finding("data_access_or_sharing_breach", `Customer data was disclosed to a third party without recorded consent or lawful basis${meta(breach).sensitive === true ? " (sensitive data)" : ""}.`, [breach], 0, 0);
        else if (ok) f = finding("data_handling_in_line_with_policy", "Consent is recorded and the data was handled in line with policy.", [ok], 0, 0);
        break;
      }
    }

    const claimed = input.claimedAmountPence;
    const findings = f ? [f] : [];

    const sorted = [...input.records].sort((a, b) => (a.event_timestamp < b.event_timestamp ? -1 : 1));
    const counts = uniq(sorted.map((r) => r.source_system)).map((s) => `${sorted.filter((r) => r.source_system === s).length} ${s}`).join(", ");
    const span = sorted.length ? `${sorted[0]?.event_timestamp.slice(0, 10)} to ${sorted[sorted.length - 1]?.event_timestamp.slice(0, 10)}` : "no records";
    return {
      findings: f ? findings : [{ type: "no_anomaly", summary: "No supporting record could be identified for this complaint.", record_refs: [sorted[0] ? ref(sorted[0]) : { source_system: "T24", record_id: "NONE" }] }],
      conflicts,
      timeline_summary: `Evidence spans ${span}: ${counts || "no records"}.`,
      claimed_amount_pence: claimed,
      confidence: f ? 0.95 : 0.4,
    };
  }
}
