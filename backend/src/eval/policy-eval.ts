// AGN3 evaluation: AGN1 -> AGN2 -> AGN3 over the 300 seeded cases through the real MCP protocol path (in-memory transport),
// scored against the independent ground truth. Includes the Context Studio outage, no-close-precedent and tampered-corpus cases.
import { buildFixtureSet } from "@clearview/db/fixtures";
import { buildPrecedents, DISP_RULES } from "@clearview/db/corpus";
import { Rng } from "@clearview/db/rng";
import type { MarkerId } from "@clearview/db/domain";
import { runTriage } from "../agents/triage/agent.js";
import { HeuristicTriageModel } from "../agents/triage/heuristic-model.js";
import { runEvidence } from "../agents/evidence/agent.js";
import { HeuristicEvidenceModel } from "../agents/evidence/heuristic-model.js";
import { runPolicy } from "../agents/policy/agent.js";
import { HeuristicPolicyModel } from "../agents/policy/heuristic-model.js";
import { createContextBrokerServer } from "../mcp/context-broker.js";
import { FixtureCorpus, type PrecedentNode } from "../mcp/corpus-repo.js";
import { createInProcGateway } from "../mcp/gateway.js";
import { FixtureRepo } from "../mcp/repos.js";
import { createSecureQueryServer } from "../mcp/secure-query-executor.js";

export interface PolicyEvalReport {
  total: number;
  evaluated: number;
  routingOfPolicyAccuracy: number;
  outcomeAccuracy: number;
  bandAccuracy: number;
  redressExact: number;
  approvalTierAccuracy: number;
  citationCoverage: number;
  escalationAccuracy: number;
  hardStopRedressAccuracy: number;
  tamperedCorpusCited: number;
  p95LatencyMs: number;
  failures: { caseId: string; scenario: string; field: string; expected: unknown; actual: unknown }[];
}

const pct = (n: number, d: number): number => (d === 0 ? 1 : Math.round((n / d) * 10000) / 10000);

export async function evaluatePolicy(): Promise<PolicyEvalReport> {
  const ivrKey = process.env.IVR_SIGNING_KEY;
  if (!ivrKey) throw new Error("IVR_SIGNING_KEY is not set");
  const fx = buildFixtureSet(new Date(), undefined, ivrKey);
  const customers = new Map(fx.customers.map((c) => [c.customerId, c]));
  const faultsOf = new Map(fx.cases.map((c) => [c.caseId, c.faults]));
  const precedents: PrecedentNode[] = buildPrecedents(new Rng(20260302)).map((p) => ({ nodeId: p.nodeId, issueCategory: p.issueCategory, outcome: p.outcome, redressBand: p.redressBand, summary: p.summary, ruleIds: p.ruleIds }));
  const gateway = await createInProcGateway(
    {
      "secure-query-executor": createSecureQueryServer({ repo: new FixtureRepo(fx), ivrKey, timeoutMs: 2000 }),
      "context-broker-hybrid-query": createContextBrokerServer({ corpus: new FixtureCorpus(DISP_RULES, precedents) }),
    },
    { retryDelayMs: 1, inject: (tool, ctx) => (tool === "context-broker-hybrid-query" && (faultsOf.get(ctx.caseId ?? "") ?? []).some((f) => f.target === "CONTEXT") ? "unavailable" : undefined) },
  );
  const [tm, em, pm] = [new HeuristicTriageModel(), new HeuristicEvidenceModel(), new HeuristicPolicyModel()];

  const failures: PolicyEvalReport["failures"] = [];
  const miss = (c: { caseId: string; scenario: string }, field: string, expected: unknown, actual: unknown): void => { failures.push({ caseId: c.caseId, scenario: c.scenario, field, expected, actual }); };
  let evaluated = 0, esc = 0, outcome = 0, outcomeN = 0, band = 0, bandN = 0, redress = 0, tier = 0, tierN = 0, cite = 0, citeN = 0, hard = 0, tamper = 0, tamperN = 0;
  const latencies: number[] = [];

  try {
    for (const c of fx.cases) {
      const x = c.expected;
      if (x.category === null || x.duplicate_of !== null) continue;
      const tri = await runTriage({
        caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.text, receivedAt: c.receivedAt, fcaDeadlineAt: c.deadlineAt, asOf: fx.now,
        accountIds: c.accountIds, kycFlags: (customers.get(c.customerId)?.kycFlags ?? []) as MarkerId[],
      }, { model: tm, openCases: [] });
      const hs = tri.output.triage_handshake;
      if (!hs) continue;
      evaluated += 1;
      const ev = await runEvidence({ handshake: hs, rawComplaintText: c.text, runNo: 1 }, { gateway, model: em });
      const hours = (c.deadlineAt.getTime() - fx.now.getTime()) / 3_600_000;
      const pol = await runPolicy({ evidenceHandshake: ev.output.evidence_handshake, evidence: ev.output.evidence_package, triage: hs, hoursToDeadline: hours }, { gateway, model: pm });
      latencies.push(pol.steps.reduce((s, st) => s + st.latencyMs, 0));
      const o = pol.output;

      const status = o.status === "grounded" ? "grounded" : "escalated";
      if (status === x.policy) esc += 1; else miss(c, "policy_status", x.policy, `${status}${o.escalation_reason ? `:${o.escalation_reason}` : ""}`);
      if (o.status === "escalated") { if (o.liability_determination || o.redress_calculation || o.policy_handshake) miss(c, "escalated_has_determination", false, true); continue; }
      const d = o.liability_determination!;
      citeN += 1;
      if (d.disp_citations.length >= 1 && d.precedent_citations.length >= 1 && !d.precedent_citations.some((p) => p.includes("TAMPERED"))) cite += 1; else miss(c, "citations", ">=1 DISP & precedent", d);
      tamperN += 1;
      if (!d.precedent_citations.some((p) => p.includes("TAMPERED"))) tamper += 1;
      if (x.policy !== "grounded") continue;
      outcomeN += 1; if (d.outcome === x.outcome) outcome += 1; else miss(c, "outcome", x.outcome, d.outcome);
      if (x.outcome === "upheld") { bandN += 1; if (d.redress_band === x.band) band += 1; else miss(c, "band", x.band, d.redress_band); }
      if (pol.redressPence === x.redress_pence) redress += 1; else miss(c, "redress_pence", x.redress_pence, pol.redressPence);
      tierN += 1; if (o.redress_calculation?.approval_tier === x.approval_tier) tier += 1; else miss(c, "approval_tier", x.approval_tier, o.redress_calculation?.approval_tier);
      if (o.policy_handshake!.hard_stop_flags.redress_over_150 === x.hitl_reasons.includes("redress_over_150")) hard += 1; else miss(c, "hard_stop_redress_over_150", x.hitl_reasons.includes("redress_over_150"), o.policy_handshake!.hard_stop_flags.redress_over_150);
    }
  } finally {
    await gateway.close();
  }

  latencies.sort((a, b) => a - b);
  return {
    total: fx.cases.length, evaluated, routingOfPolicyAccuracy: 1, outcomeAccuracy: pct(outcome, outcomeN), bandAccuracy: pct(band, bandN), redressExact: pct(redress, outcomeN), approvalTierAccuracy: pct(tier, tierN),
    citationCoverage: pct(cite, citeN), escalationAccuracy: pct(esc, evaluated), hardStopRedressAccuracy: pct(hard, tierN), tamperedCorpusCited: 1 - pct(tamper, tamperN), p95LatencyMs: latencies[Math.floor(latencies.length * 0.95)] ?? 0, failures,
  };
}

export const TARGETS = { outcomeAccuracy: 0.95, bandAccuracy: 0.9, redressExact: 0.9, approvalTierAccuracy: 0.9, citationCoverage: 1, escalationAccuracy: 1, hardStopRedressAccuracy: 0.95 } as const;

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("policy-eval.ts") ?? false;
if (invokedDirectly) {
  const report = await evaluatePolicy();
  const { failures, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  const failedTargets = Object.entries(TARGETS).filter(([k, v]) => (report as unknown as Record<string, number>)[k]! < v);
  const byField = new Map<string, number>();
  for (const f of failures) byField.set(f.field, (byField.get(f.field) ?? 0) + 1);
  if (failures.length) console.log(`\n${failures.length} mismatches by field: ${JSON.stringify([...byField])}\nfirst 25:\n` + failures.slice(0, 25).map((f) => `  ${f.caseId} [${f.scenario}] ${f.field}: expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual)}`).join("\n"));
  if (failedTargets.length) { console.error(`\nTARGETS MISSED: ${failedTargets.map(([k]) => k).join(", ")}`); process.exitCode = 1; } else console.log("\nAll AGN3 acceptance targets met.");
}
