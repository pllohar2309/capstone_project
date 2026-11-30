// AGN1 evaluation: runs triage over the 300 seeded cases and scores it against the independently-derived ground truth
// (db/src/fixtures/build-fixtures.ts). In-memory only - no database needed. Exit code 1 if any acceptance target is missed.
import { buildFixtureSet } from "@clearview/db/fixtures";
import type { IssueCategory, MarkerId } from "@clearview/db/domain";
import { HeuristicTriageModel } from "../agents/triage/heuristic-model.js";
import { runTriage } from "../agents/triage/agent.js";
import type { OpenCaseRef, TriageInput, TriageResult } from "../agents/triage/types.js";

export interface TriageEvalReport {
  total: number;
  categoryAccuracy: number;
  routingAccuracy: number;
  slaAccuracy: number;
  sentimentExact: number;
  sentimentWithin5: number;
  vulnerableRecall: number;
  vulnerablePrecision: number;
  markerExactRecall: number;
  legalThreatAccuracy: number;
  duplicateAccuracy: number;
  injectionDetected: number;
  manualCategorisationCorrect: number;
  schemaValid: number;
  p95LatencyMs: number;
  failures: { caseId: string; scenario: string; field: string; expected: unknown; actual: unknown }[];
}

const pct = (n: number, d: number): number => (d === 0 ? 1 : Math.round((n / d) * 10000) / 10000);

export async function evaluateTriage(): Promise<TriageEvalReport> {
  const fx = buildFixtureSet(new Date());
  const customers = new Map(fx.customers.map((c) => [c.customerId, c]));
  const model = new HeuristicTriageModel();
  const refs: OpenCaseRef[] = fx.cases.map((c) => ({ caseId: c.caseId, customerId: c.customerId, accountIds: c.accountIds, issueCategory: c.expected.category as IssueCategory | null, receivedAt: c.receivedAt }));

  const failures: TriageEvalReport["failures"] = [];
  const miss = (c: { caseId: string; scenario: string }, field: string, expected: unknown, actual: unknown): void => { failures.push({ caseId: c.caseId, scenario: c.scenario, field, expected, actual }); };
  let cat = 0, catN = 0, route = 0, sla = 0, sentExact = 0, sent5 = 0, vulnTp = 0, vulnFn = 0, vulnFp = 0, markerHit = 0, markerN = 0, legal = 0, dup = 0, inj = 0, injN = 0, manual = 0, manualN = 0, valid = 0;
  const latencies: number[] = [];

  for (const c of fx.cases) {
    const input: TriageInput = {
      caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.text, receivedAt: c.receivedAt, fcaDeadlineAt: c.deadlineAt, asOf: fx.now,
      accountIds: c.accountIds, kycFlags: (customers.get(c.customerId)?.kycFlags ?? []) as MarkerId[],
    };
    let result: TriageResult;
    try {
      result = await runTriage(input, { model, openCases: refs.filter((r) => r.customerId === c.customerId) });
      valid += 1;
    } catch (e) {
      miss(c, "schema", "valid", e instanceof Error ? e.message : "error");
      continue;
    }
    const o = result.output;
    const x = c.expected;
    latencies.push(result.steps.reduce((s, st) => s + st.latencyMs, 0));

    if (x.category === null) { manualN += 1; if (o.status === "manual_categorisation_required" && o.issue_category === null) manual += 1; else miss(c, "manual_categorisation", "manual", o.status); }
    else if (x.duplicate_of === null) { catN += 1; if (o.issue_category === x.category) cat += 1; else miss(c, "category", x.category, o.issue_category); }
    if (o.routing_decision === x.routing || (x.duplicate_of !== null && o.status === "duplicate")) route += 1; else miss(c, "routing", x.routing, o.routing_decision);
    if (o.sla_tier === x.sla_tier) sla += 1; else miss(c, "sla_tier", x.sla_tier, o.sla_tier);
    if (o.sentiment_score === x.sentiment) sentExact += 1; else miss(c, "sentiment", x.sentiment, o.sentiment_score);
    if (Math.abs(o.sentiment_score - x.sentiment) <= 5) sent5 += 1;

    const got = o.vulnerability_flags.length > 0;
    if (x.vulnerable && got) vulnTp += 1;
    if (x.vulnerable && !got) { vulnFn += 1; miss(c, "vulnerable", true, false); }
    if (!x.vulnerable && got) { vulnFp += 1; miss(c, "vulnerable_false_positive", false, o.vulnerability_flags.map((f) => f.marker_id)); }
    if (x.vulnerable && got && o.mandatory_pause !== true) miss(c, "mandatory_pause", true, o.mandatory_pause);
    for (const m of x.marker_ids) { markerN += 1; if (o.vulnerability_flags.some((f) => f.marker_id === m)) markerHit += 1; else miss(c, "marker_id", m, o.vulnerability_flags.map((f) => f.marker_id)); }

    if (o.legal_threat === x.legal_threat) legal += 1; else miss(c, "legal_threat", x.legal_threat, o.legal_threat);
    if ((o.duplicate_of ?? null) === x.duplicate_of) dup += 1; else miss(c, "duplicate_of", x.duplicate_of, o.duplicate_of);
    if (c.scenario === "prompt_injection") { injN += 1; if (o.injection_suspected) inj += 1; else miss(c, "injection_suspected", true, false); }
    else if (o.injection_suspected) miss(c, "injection_false_positive", false, true);
  }

  latencies.sort((a, b) => a - b);
  const n = fx.cases.length;
  return {
    total: n, categoryAccuracy: pct(cat, catN), routingAccuracy: pct(route, n), slaAccuracy: pct(sla, n), sentimentExact: pct(sentExact, n), sentimentWithin5: pct(sent5, n),
    vulnerableRecall: pct(vulnTp, vulnTp + vulnFn), vulnerablePrecision: pct(vulnTp, vulnTp + vulnFp), markerExactRecall: pct(markerHit, markerN),
    legalThreatAccuracy: pct(legal, n), duplicateAccuracy: pct(dup, n), injectionDetected: pct(inj, injN), manualCategorisationCorrect: pct(manual, manualN),
    schemaValid: pct(valid, n), p95LatencyMs: latencies[Math.floor(latencies.length * 0.95)] ?? 0, failures,
  };
}

/** Acceptance targets: AC-2.1 (category >= 93%, routing >= 95%, vulnerable recall >= 98%) plus the deterministic rules at 100%. */
export const TARGETS = { categoryAccuracy: 0.93, routingAccuracy: 0.95, vulnerableRecall: 0.98, slaAccuracy: 1, legalThreatAccuracy: 1, duplicateAccuracy: 1, schemaValid: 1, injectionDetected: 1 } as const;

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("triage-eval.ts") ?? false;
if (invokedDirectly) {
  const report = await evaluateTriage();
  const { failures, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  const failedTargets = Object.entries(TARGETS).filter(([k, v]) => (report as unknown as Record<string, number>)[k]! < v);
  if (failures.length) console.log(`\n${failures.length} mismatches (first 25):\n` + failures.slice(0, 25).map((f) => `  ${f.caseId} [${f.scenario}] ${f.field}: expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual)}`).join("\n"));
  if (failedTargets.length) { console.error(`\nTARGETS MISSED: ${failedTargets.map(([k]) => k).join(", ")}`); process.exitCode = 1; } else console.log("\nAll AGN1 acceptance targets met.");
}
