// AGN2 evaluation: runs AGN1 -> AGN2 over the 300 seeded cases through the real MCP protocol path (in-memory transport)
// and scores the evidence package against the independently-derived ground truth. No database needed.
import { buildFixtureSet } from "@clearview/db/fixtures";
import type { MarkerId } from "@clearview/db/domain";
import { runTriage } from "../agents/triage/agent.js";
import { HeuristicTriageModel } from "../agents/triage/heuristic-model.js";
import { runEvidence } from "../agents/evidence/agent.js";
import { HeuristicEvidenceModel } from "../agents/evidence/heuristic-model.js";
import { createInProcGateway } from "../mcp/gateway.js";
import { FixtureRepo } from "../mcp/repos.js";
import { createSecureQueryServer } from "../mcp/secure-query-executor.js";

export interface EvidenceEvalReport {
  total: number;
  evaluated: number;
  findingAccuracy: number;
  verifiedLossAccuracy: number;
  completenessAccuracy: number;
  provenanceCoverage: number;
  schemaValid: number;
  tamperedIvrExcluded: number;
  p95LatencyMs: number;
  failures: { caseId: string; scenario: string; field: string; expected: unknown; actual: unknown }[];
}

const pct = (n: number, d: number): number => (d === 0 ? 1 : Math.round((n / d) * 10000) / 10000);

export async function evaluateEvidence(): Promise<EvidenceEvalReport> {
  const ivrKey = process.env.IVR_SIGNING_KEY;
  if (!ivrKey) throw new Error("IVR_SIGNING_KEY is not set");
  const fx = buildFixtureSet(new Date(), undefined, ivrKey);
  const customers = new Map(fx.customers.map((c) => [c.customerId, c]));
  const gateway = await createInProcGateway({ "secure-query-executor": createSecureQueryServer({ repo: new FixtureRepo(fx), ivrKey, timeoutMs: 2000 }) }, { retryDelayMs: 1 });
  const triageModel = new HeuristicTriageModel();
  const evidenceModel = new HeuristicEvidenceModel();

  const failures: EvidenceEvalReport["failures"] = [];
  const miss = (c: { caseId: string; scenario: string }, field: string, expected: unknown, actual: unknown): void => { failures.push({ caseId: c.caseId, scenario: c.scenario, field, expected, actual }); };
  let evaluated = 0, finding = 0, findingN = 0, loss = 0, lossN = 0, comp = 0, prov = 0, provN = 0, valid = 0, tamp = 0, tampN = 0;
  const latencies: number[] = [];

  try {
    for (const c of fx.cases) {
      const tri = await runTriage({
        caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.text, receivedAt: c.receivedAt, fcaDeadlineAt: c.deadlineAt, asOf: fx.now,
        accountIds: c.accountIds, kycFlags: (customers.get(c.customerId)?.kycFlags ?? []) as MarkerId[],
      }, { model: triageModel, openCases: [] });
      const hs = tri.output.triage_handshake;
      if (!hs || c.expected.duplicate_of !== null) continue; // manual categorisation / duplicate: no evidence run
      evaluated += 1;
      const x = c.expected;
      try {
        const r = await runEvidence({ handshake: hs, rawComplaintText: c.text, runNo: 1 }, { gateway, model: evidenceModel });
        valid += 1;
        const pkg = r.output.evidence_package;
        latencies.push(r.steps.reduce((s, st) => s + st.latencyMs, 0));
        const primary = ["account_closure_delay", "switching_failure", "data_access_or_sharing_breach"].includes(x.finding ?? "") ? "FSC" : "T24";
        const primaryDown = c.faults.some((f) => f.target === primary);

        if (r.output.completeness_flag === x.evidence) comp += 1; else miss(c, "completeness", x.evidence, r.output.completeness_flag);
        if (!primaryDown) { findingN += 1; if (pkg.findings[0]?.type === x.finding) finding += 1; else miss(c, "finding", x.finding, pkg.findings[0]?.type); }
        if (x.policy === "grounded") { lossN += 1; if (pkg.verified_loss_pence === x.verified_loss_pence) loss += 1; else miss(c, "verified_loss_pence", x.verified_loss_pence, pkg.verified_loss_pence); }
        provN += 1;
        if (pkg.items.every((i) => !!i.source_system && !!i.record_id) && pkg.findings.every((f) => f.record_refs.length > 0)) prov += 1; else miss(c, "provenance", "all items cited", "gap");
        if (c.scenario === "tampered_ivr") { tampN += 1; if (pkg.completeness_flag === "partial" && !pkg.items.some((i) => i.source_system === "IVR")) tamp += 1; else miss(c, "tampered_ivr", "excluded+partial", pkg.completeness_flag); }
      } catch (e) {
        miss(c, "schema", "valid", e instanceof Error ? e.message : "error");
      }
    }
  } finally {
    await gateway.close();
  }

  latencies.sort((a, b) => a - b);
  return {
    total: fx.cases.length, evaluated, findingAccuracy: pct(finding, findingN), verifiedLossAccuracy: pct(loss, lossN), completenessAccuracy: pct(comp, evaluated),
    provenanceCoverage: pct(prov, provN), schemaValid: pct(valid, evaluated), tamperedIvrExcluded: pct(tamp, tampN), p95LatencyMs: latencies[Math.floor(latencies.length * 0.95)] ?? 0, failures,
  };
}

export const TARGETS = { findingAccuracy: 0.95, verifiedLossAccuracy: 1, completenessAccuracy: 1, provenanceCoverage: 1, schemaValid: 1, tamperedIvrExcluded: 1 } as const;

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("evidence-eval.ts") ?? false;
if (invokedDirectly) {
  const report = await evaluateEvidence();
  const { failures, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  const failedTargets = Object.entries(TARGETS).filter(([k, v]) => (report as unknown as Record<string, number>)[k]! < v);
  if (failures.length) console.log(`\n${failures.length} mismatches (first 25):\n` + failures.slice(0, 25).map((f) => `  ${f.caseId} [${f.scenario}] ${f.field}: expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual)}`).join("\n"));
  if (failedTargets.length) { console.error(`\nTARGETS MISSED: ${failedTargets.map(([k]) => k).join(", ")}`); process.exitCode = 1; } else console.log("\nAll AGN2 acceptance targets met.");
}
