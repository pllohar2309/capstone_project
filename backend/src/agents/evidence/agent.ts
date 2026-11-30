// AGN2 Evidence Agent - ATS8..ATS9.
//   ATS8 gather evidence (ENG1/TOL1): T24, CAMS, FSC and IVR queried in parallel through secure-query-executor
//   ATS9 reconcile & assemble (model + code): timeline, findings, conflicts, gaps, verified loss
// Everything that carries money or a control decision is computed in code from the verified records, never taken from a
// model: verified_loss_pence, completeness, detriment band and provenance (BR-05). A model can only propose findings that
// reference records which actually exist; otherwise its output is rejected and the deterministic provider is used.
import { lossBandOf, type SourceSystem } from "@clearview/db/domain";
import { isValid, validate } from "../../lib/schemas.js";
import type { McpGateway, ToolCallRecord } from "../../mcp/gateway.js";
import type { SecureQueryInput, SecureQueryOutput } from "../../mcp/secure-query-executor.js";
import { elapsedMs, nowMs, resilient, round2, type Log } from "../common.js";
import { sanitiseComplaint } from "../triage/guards.js";
import { HeuristicEvidenceModel } from "./heuristic-model.js";
import type {
  Detriment, EvidenceInput, EvidenceModel, EvidenceOutput, EvidencePackage, EvidenceRecord, EvidenceResult, Finding, SourceStatus, StepResult,
} from "./types.js";

export interface EvidenceDeps {
  gateway: McpGateway;
  model: EvidenceModel;
  log?: Log;
}

const fallbackModel = new HeuristicEvidenceModel();
const SYSTEMS: { system: SourceSystem; queryType: SecureQueryInput["query_type"] }[] = [
  { system: "T24", queryType: "transactions_fees" },
  { system: "CAMS", queryType: "card_authorisations_chargebacks" },
  { system: "FSC", queryType: "interaction_kyc_history" },
  { system: "IVR", queryType: "call_transcripts" },
];
const ref = (s: string, id: string): string => `${s}:${id}`;
const meta = (r: EvidenceRecord): Record<string, unknown> => ((r.payload.meta as Record<string, unknown> | undefined) ?? {});

/** The amount the customer states (first GBP figure in the sanitised complaint), in pence. Null if none is stated. */
export function claimedAmountPence(rawText: string): number | null {
  const m = /£\s?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?/.exec(sanitiseComplaint(rawText).clean);
  if (!m) return null;
  return Number((m[1] as string).replace(/,/g, "")) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0);
}

/** Sum of refund-eligible ledger amounts among the referenced records (each record counted once). */
function refundableOf(refs: { source_system: SourceSystem; record_id: string }[], index: Map<string, EvidenceRecord>): number {
  const seen = new Set<string>();
  let sum = 0;
  for (const r of refs) {
    const k = ref(r.source_system, r.record_id);
    if (seen.has(k)) continue;
    seen.add(k);
    const rec = index.get(k);
    if (rec && meta(rec).refundable === true) sum += Math.abs(Number(rec.payload.amount_pence ?? 0));
  }
  return sum;
}

export async function runEvidence(input: EvidenceInput, deps: EvidenceDeps): Promise<EvidenceResult> {
  const { handshake } = input;
  const steps: StepResult[] = [];

  // ---- ATS8: gather multi-system evidence (parallel, retry x2 inside the gateway) ------------------------------------
  const t8 = nowMs();
  const calls: ToolCallRecord[] = [];
  const gathered = await Promise.all(
    SYSTEMS.map(async ({ system, queryType }) => {
      const res = await deps.gateway.call<SecureQueryOutput>(
        "secure-query-executor",
        { system_id: system, case_id: handshake.case_id, customer_id: handshake.customer_id, query_type: queryType },
        { caseId: handshake.case_id, system },
      );
      calls.push(res.record);
      return { system, res };
    }),
  );

  const records: EvidenceRecord[] = [];
  const sourceStatus: SourceStatus[] = [];
  const gaps: string[] = [];
  for (const { system, res } of gathered) {
    if (!res.ok || !res.data) {
      sourceStatus.push({ source_system: system, completeness_flag: "failed", records: 0, attempts: res.record.attempts, note: "source unavailable after retries" });
      gaps.push(`${system}: source did not respond after ${res.record.attempts} attempt(s); evidence from this system is missing`);
      continue;
    }
    let kept = 0;
    for (const raw of res.data.record_set) {
      const { record_id: recordId, event_timestamp: ts, ...payload } = raw as { record_id?: unknown; event_timestamp?: unknown } & Record<string, unknown>;
      // BR-05: no evidence item without provenance (source_system + record_id) and a timestamp
      if (typeof recordId !== "string" || !recordId || typeof ts !== "string") {
        gaps.push(`${system}: a record without provenance was rejected`);
        continue;
      }
      records.push({ source_system: system, record_id: recordId, event_timestamp: ts, payload });
      kept += 1;
    }
    sourceStatus.push({ source_system: system, completeness_flag: res.data.completeness_flag, records: kept, attempts: res.record.attempts, ...(res.data.note ? { note: res.data.note } : {}) });
    if (res.data.completeness_flag === "partial") gaps.push(`${system}: ${res.data.note ?? "partial result"}`);
  }
  const degraded = sourceStatus.filter((s) => s.completeness_flag === "failed" || s.completeness_flag === "partial");
  const answered = sourceStatus.filter((s) => s.completeness_flag !== "not_applicable");
  steps.push({
    stepId: "ATS8", status: "completed", latencyMs: elapsedMs(t8),
    confidence: round2(answered.length ? answered.filter((s) => s.completeness_flag === "complete").length / answered.length : 1),
    summary: `${records.length} records from ${sourceStatus.filter((s) => s.completeness_flag === "complete").length}/${SYSTEMS.length} systems${degraded.length ? ` (${degraded.map((d) => `${d.source_system} ${d.completeness_flag}`).join(", ")})` : ""}`,
    decision: { sources: sourceStatus, record_count: records.length }, mcpCalls: calls,
  });

  // ---- ATS9: reconcile & assemble -------------------------------------------------------------------------------------
  const t9 = nowMs();
  records.sort((a, b) => (a.event_timestamp < b.event_timestamp ? -1 : a.event_timestamp > b.event_timestamp ? 1 : a.record_id < b.record_id ? -1 : 1));
  const index = new Map(records.map((r) => [ref(r.source_system, r.record_id), r]));
  const claimed = claimedAmountPence(input.rawComplaintText);

  let findings: Finding[] = [];
  let conflicts: string[] = [];
  let timeline = "No records were retrieved.";
  let modelConfidence = 0.3;
  let usedFallback = false;
  if (records.length > 0) {
    const r = await resilient({
      label: "ATS9", schema: "agn2-evidence", def: "LlmReconcileOutput", provider: deps.model.name, ...(deps.log ? { log: deps.log } : {}),
      primary: () => deps.model.reconcile({ category: handshake.issue_category, records, sourceStatus, claimedAmountPence: claimed }),
      fallback: () => fallbackModel.reconcile({ category: handshake.issue_category, records, sourceStatus, claimedAmountPence: claimed }),
      check: (v) => {
        for (const f of v.findings) for (const rr of f.record_refs) if (!index.has(ref(rr.source_system, rr.record_id))) throw new Error("finding references a record that is not in the evidence");
      },
    });
    usedFallback = r.usedFallback;
    findings = r.value.findings.filter((f) => f.type !== "no_anomaly");
    conflicts = r.value.conflicts;
    timeline = r.value.timeline_summary;
    modelConfidence = r.value.confidence;
  } else {
    gaps.push("No evidence records could be retrieved; no finding can be asserted");
  }

  // money and detriment are recomputed in code from the verified records
  findings = findings.map((f) => ({ ...f, refundable_pence: refundableOf(f.record_refs, index) }));
  const verified = refundableOf(findings.flatMap((f) => f.record_refs), index);
  const refRecords = findings.flatMap((f) => f.record_refs).map((r) => index.get(ref(r.source_system, r.record_id))).filter((r): r is EvidenceRecord => !!r);
  const detriment: Detriment = {
    loss_band: lossBandOf(verified),
    consequential: refRecords.some((r) => meta(r).consequential === true),
    sensitive: refRecords.some((r) => r.source_system === "FSC" && meta(r).sensitive === true),
  };
  if (findings.length === 0 && records.length > 0) gaps.push("The records retrieved do not support any specific finding");
  if (claimed !== null && verified > 0 && claimed > verified) conflicts = [...conflicts, `Customer states £${(claimed / 100).toFixed(2)} but verified records support £${(verified / 100).toFixed(2)}`];

  // confidence: model confidence, lowered for every degraded source and for unresolved conflicts (AC-3.2)
  const completeness: "complete" | "partial" = degraded.length > 0 ? "partial" : "complete";
  const confidence = round2(Math.max(0, Math.min(1, modelConfidence - 0.12 * degraded.length - 0.02 * conflicts.length)));
  const pkg: EvidencePackage = {
    evidence_package_ref: `EVP-${handshake.case_id.slice(4)}${input.runNo > 1 ? `-R${input.runNo}` : ""}`,
    case_id: handshake.case_id,
    items: records.map((r) => ({ source_system: r.source_system, record_id: r.record_id, event_timestamp: r.event_timestamp, payload: r.payload })),
    completeness_flag: completeness, conflicts, findings, gaps, verified_loss_pence: verified, claimed_amount_pence: claimed,
    source_status: sourceStatus, timeline_summary: timeline.slice(0, 2000), confidence, detriment,
  };
  const output: EvidenceOutput = {
    evidence_package: pkg, completeness_flag: completeness,
    evidence_handshake: { case_id: handshake.case_id, issue_category: handshake.issue_category, evidence_package_ref: pkg.evidence_package_ref, completeness_flag: completeness, conflicts, evidence_confidence: confidence },
  };
  validate("agn2-evidence", "Output", output);
  if (!isValid("agn2-evidence", "EvidenceHandshake", output.evidence_handshake)) validate("agn2-evidence", "EvidenceHandshake", output.evidence_handshake);
  steps.push({
    stepId: "ATS9", status: "completed", latencyMs: elapsedMs(t9), confidence,
    summary: `${pkg.evidence_package_ref}: ${findings[0]?.type ?? "no finding"}, verified loss £${(verified / 100).toFixed(2)}, ${completeness}${conflicts.length ? `, ${conflicts.length} conflict(s)` : ""}`,
    decision: { evidence_package_ref: pkg.evidence_package_ref, finding_types: findings.map((f) => f.type), verified_loss_pence: verified, completeness_flag: completeness, gaps, conflicts, detriment, provider: deps.model.name, fallback_used: usedFallback },
  });
  deps.log?.({ level: "info", msg: "evidence complete", case_id: handshake.case_id, completeness, findings: findings.length, verified_loss_pence: verified, latency_ms: steps.reduce((s, x) => s + x.latencyMs, 0) });
  return { output, steps };
}
