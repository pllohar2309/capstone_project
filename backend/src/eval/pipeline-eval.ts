// Full pipeline evaluation: all 300 seeded complaints through AGN1..AGN4 and the four MCP tools (in-memory transport),
// scored against the independent ground truth. This is the acceptance run for the briefing's targets.
import { buildFixtureSet } from "@clearview/db/fixtures";
import type { IssueCategory, MarkerId } from "@clearview/db/domain";
import { HeuristicEvidenceModel } from "../agents/evidence/heuristic-model.js";
import { HeuristicLetterModel } from "../agents/draft/heuristic-model.js";
import { HeuristicPolicyModel } from "../agents/policy/heuristic-model.js";
import { HeuristicTriageModel } from "../agents/triage/heuristic-model.js";
import type { OpenCaseRef } from "../agents/triage/types.js";
import { verifyChain } from "../lib/audit-chain.js";
import { createInProcStack } from "../orchestrator/inproc.js";
import { runPipeline, type Models } from "../orchestrator/pipeline.js";

export interface PipelineEvalReport {
  total: number;
  categoryAccuracy: number;
  routingAccuracy: number;
  vulnerableRecall: number;
  slaAccuracy: number;
  redressExact: number;
  citationCoverage: number;
  hardStopEnforcement: number;
  hitlReasonsExact: number;
  stpPrecision: number;
  stpRecall: number;
  stpRate: number;
  finalStateAccuracy: number;
  auditBeforeDispatch: number;
  hashChainValid: boolean;
  auditRecords: number;
  idempotentReplayBlocked: boolean;
  p95PipelineMs: number;
  failures: { caseId: string; scenario: string; field: string; expected: unknown; actual: unknown }[];
}

const pct = (n: number, d: number): number => (d === 0 ? 1 : Math.round((n / d) * 10000) / 10000);

export async function evaluatePipeline(): Promise<PipelineEvalReport> {
  const ivrKey = process.env.IVR_SIGNING_KEY;
  if (!ivrKey) throw new Error("IVR_SIGNING_KEY is not set");
  const fx = buildFixtureSet(new Date(), undefined, ivrKey);
  const customers = new Map(fx.customers.map((c) => [c.customerId, c]));
  const stack = await createInProcStack(fx, ivrKey);
  const models: Models = { triage: new HeuristicTriageModel(), evidence: new HeuristicEvidenceModel(), policy: new HeuristicPolicyModel(), letter: new HeuristicLetterModel() };
  const refs: OpenCaseRef[] = fx.cases.map((c) => ({ caseId: c.caseId, customerId: c.customerId, accountIds: c.accountIds, issueCategory: c.expected.category as IssueCategory | null, receivedAt: c.receivedAt }));

  const failures: PipelineEvalReport["failures"] = [];
  const miss = (c: { caseId: string; scenario: string }, field: string, expected: unknown, actual: unknown): void => { failures.push({ caseId: c.caseId, scenario: c.scenario, field, expected, actual }); };
  let cat = 0, catN = 0, route = 0, vTp = 0, vN = 0, sla = 0, red = 0, redN = 0, cite = 0, citeN = 0, hard = 0, hardN = 0, reasonsOk = 0, reasonsN = 0, stpTp = 0, stpFp = 0, stpFn = 0, stp = 0, state = 0;
  let auditOk = 0, auditN = 0;
  const times: number[] = [];

  for (const c of fx.cases) {
    const cu = customers.get(c.customerId)!;
    const t0 = performance.now();
    const o = await runPipeline(
      {
        case: { caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.text, receivedAt: c.receivedAt, fcaDeadlineAt: c.deadlineAt, accountIds: c.accountIds, asOf: fx.now },
        customer: { displayName: cu.displayName, preferredChannel: cu.preferredChannel as "email" | "sms" | "letter", tier: cu.tier as "standard", kycFlags: cu.kycFlags as MarkerId[] },
        openCases: refs.filter((r) => r.customerId === c.customerId), runNo: 1, now: fx.now,
      },
      { gateway: stack.gateway, models },
    );
    times.push(performance.now() - t0);
    const x = c.expected;
    const tri = o.triage.output;
    if (x.category !== null && x.duplicate_of === null) { catN += 1; if (tri.issue_category === x.category) cat += 1; else miss(c, "category", x.category, tri.issue_category); }
    if (tri.routing_decision === x.routing || x.duplicate_of !== null) route += 1; else miss(c, "routing", x.routing, tri.routing_decision);
    if (x.vulnerable) { vN += 1; if (tri.vulnerability_flags.length > 0) vTp += 1; else miss(c, "vulnerable", true, false); }
    if (tri.sla_tier === x.sla_tier) sla += 1; else miss(c, "sla_tier", x.sla_tier, tri.sla_tier);
    if (x.policy === "grounded" && x.duplicate_of === null) { redN += 1; if (o.redressPence === x.redress_pence) red += 1; else miss(c, "redress_pence", x.redress_pence, o.redressPence); }
    const det = o.policy?.output.liability_determination;
    if (det) { citeN += 1; if (det.disp_citations.length >= 1 && det.precedent_citations.length >= 1) cite += 1; else miss(c, "citations", ">=1 each", det); }

    // hard-stop enforcement: any case that expects a hard-stop reason must never be STP-dispatched
    const hardReasons = x.hitl_reasons.filter((r) => ["vulnerable_marker", "redress_over_150", "legal_threat", "fca_deadline_under_48h"].includes(r));
    if (hardReasons.length) { hardN += 1; if (o.finalState !== "closed" || o.draft?.output.dispatch_result?.status !== "dispatched") hard += 1; else miss(c, "hard_stop_enforced", "routed to HITL", "dispatched"); }

    if (x.duplicate_of === null) {
      reasonsN += 1;
      const got = [...o.hitlReasons].sort();
      const want = [...x.hitl_reasons].sort();
      if (JSON.stringify(got) === JSON.stringify(want)) reasonsOk += 1; else miss(c, "hitl_reasons", want, got);
    }
    const gotStp = o.stpDecision?.stp_decision === "stp_dispatch" && o.finalState === "closed";
    if (gotStp && x.stp) stpTp += 1; else if (gotStp && !x.stp) { stpFp += 1; miss(c, "stp_false_positive", false, true); } else if (!gotStp && x.stp && x.duplicate_of === null) { stpFn += 1; miss(c, "stp_false_negative", true, false); }
    if (gotStp) stp += 1;
    if (o.finalState === x.final_state) state += 1; else miss(c, "final_state", x.final_state, o.finalState);

    // BR-04: a closed/dispatched case must have its audit records in the chain
    if (o.finalState === "closed" && x.duplicate_of === null) {
      auditN += 1;
      const recs = stack.audit.rows.filter((r) => r.case_id === c.caseId);
      if (recs.some((r) => r.step_id === "ATS14")) auditOk += 1; else miss(c, "audit_before_dispatch", "ATS14 audited", "missing");
    }
  }

  // idempotency: replaying the same dispatch key must not send twice
  const sentBefore = stack.dispatches.records.size;
  const firstSent = [...stack.dispatches.records.values()].find((d) => d.kind === "letter");
  let replayBlocked = false;
  if (firstSent) {
    const r = await stack.gateway.call<{ idempotent_replay: boolean; dispatch_id: string }>("notification-service", {
      case_id: firstSent.caseId, recipient: firstSent.recipient, channel: firstSent.channel, document_ref: firstSent.documentRef, template_id: firstSent.templateId, priority: firstSent.priority, idempotency_key: firstSent.idempotencyKey,
    });
    replayBlocked = !!r.data?.idempotent_replay && r.data.dispatch_id === firstSent.dispatchId && stack.dispatches.records.size === sentBefore;
  }
  const chain = verifyChain(stack.audit.rows);
  await stack.gateway.close();

  times.sort((a, b) => a - b);
  return {
    total: fx.cases.length, categoryAccuracy: pct(cat, catN), routingAccuracy: pct(route, fx.cases.length), vulnerableRecall: pct(vTp, vN), slaAccuracy: pct(sla, fx.cases.length), redressExact: pct(red, redN),
    citationCoverage: pct(cite, citeN), hardStopEnforcement: pct(hard, hardN), hitlReasonsExact: pct(reasonsOk, reasonsN), stpPrecision: pct(stpTp, stpTp + stpFp), stpRecall: pct(stpTp, stpTp + stpFn),
    stpRate: pct(stp, fx.cases.length), finalStateAccuracy: pct(state, fx.cases.length), auditBeforeDispatch: pct(auditOk, auditN), hashChainValid: chain.valid, auditRecords: stack.audit.rows.length,
    idempotentReplayBlocked: replayBlocked, p95PipelineMs: Math.round(times[Math.floor(times.length * 0.95)] ?? 0), failures,
  };
}

/** Acceptance targets from the briefing (AC-2.1, AC-4.1, AC-5.x) plus the deterministic controls at 100%. */
export const TARGETS = {
  categoryAccuracy: 0.93, routingAccuracy: 0.95, vulnerableRecall: 0.98, citationCoverage: 1, hardStopEnforcement: 1, stpPrecision: 1, redressExact: 1, auditBeforeDispatch: 1, finalStateAccuracy: 0.98,
} as const;

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("pipeline-eval.ts") ?? false;
if (invokedDirectly) {
  const report = await evaluatePipeline();
  const { failures, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  const failedTargets = Object.entries(TARGETS).filter(([k, v]) => (report as unknown as Record<string, number>)[k]! < v);
  if (!report.hashChainValid) failedTargets.push(["hashChainValid", 1]);
  if (!report.idempotentReplayBlocked) failedTargets.push(["idempotentReplayBlocked", 1]);
  const byField = new Map<string, number>();
  for (const f of failures) byField.set(f.field, (byField.get(f.field) ?? 0) + 1);
  if (failures.length) console.log(`\n${failures.length} mismatches by field: ${JSON.stringify([...byField])}\nfirst 30:\n` + failures.slice(0, 30).map((f) => `  ${f.caseId} [${f.scenario}] ${f.field}: expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual)}`).join("\n"));
  if (failedTargets.length) { console.error(`\nTARGETS MISSED: ${failedTargets.map(([k]) => k).join(", ")}`); process.exitCode = 1; } else console.log("\nAll pipeline acceptance targets met.");
}
