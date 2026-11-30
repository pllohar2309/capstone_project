import { describe, expect, it } from "vitest";
import { approvalTierFor, calculateRedress, nextTier, redressOverHardStop } from "../../engine/redress.js";
import { createContextBrokerServer } from "../../mcp/context-broker.js";
import { FixtureCorpus, type PrecedentNode, type RuleNode } from "../../mcp/corpus-repo.js";
import { createInProcGateway, type McpGateway } from "../../mcp/gateway.js";
import { runPolicy } from "./agent.js";
import type { EvidencePackage } from "../evidence/types.js";
import type { TriageHandshake } from "../triage/types.js";
import type { PolicyModel } from "./types.js";
import { HeuristicPolicyModel } from "./heuristic-model.js";

const rules: RuleNode[] = [
  { nodeId: "DISP 1.4.1", title: "Investigate", text: "Investigate fairly.", topics: ["general"] },
  { nodeId: "DISP 1.4.3", title: "Redress", text: "Offer redress where upheld.", topics: ["general"] },
  { nodeId: "PRIN 2A.4", title: "Price and value", text: "Duplicate fees must be refunded.", topics: ["duplicate_charges_wrong_fees"] },
];
const prec = (i: number, over: Partial<PrecedentNode> = {}): PrecedentNode => ({
  nodeId: `PREC-${String(i).padStart(5, "0")}`, issueCategory: "duplicate_charges_wrong_fees", outcome: "upheld", redressBand: "minor",
  summary: "Finding duplicate_fee: the same fee was applied twice. lossband_low consequential_no sensitive_no. Category duplicate_charges_wrong_fees. Outcome upheld.", ruleIds: ["DISP 1.4.3", "PRIN 2A.4"], ...over,
});
const corpus = new FixtureCorpus(rules, [prec(1), prec(2), prec(3), prec(4, { outcome: "not_upheld", redressBand: "none", summary: "Finding fee_in_line_with_tariff: single fee. lossband_low consequential_no sensitive_no. Category duplicate_charges_wrong_fees. Outcome not_upheld." })]);

const triage = (over: Partial<TriageHandshake> = {}): TriageHandshake => ({
  case_id: "CMP-000001", customer_id: "CUST-10001", issue_category: "duplicate_charges_wrong_fees", sla_tier: "P3", sentiment_score: 50, vulnerability_flags: [], account_ids: ["T24-ACC-55001"],
  mandatory_pause: false, legal_threat: false, category_confidence: 0.95, ...over,
} as TriageHandshake);
const evidence = (lossPence: number, type = "duplicate_fee", over: Partial<EvidencePackage> = {}): EvidencePackage => ({
  evidence_package_ref: "EVP-000001", case_id: "CMP-000001", items: [], completeness_flag: "complete", conflicts: [],
  findings: [{ type: type as never, summary: "Fee charged twice.", amount_pence: lossPence, refundable_pence: lossPence, record_refs: [{ source_system: "T24", record_id: "TXN-000001" }] }],
  gaps: [], verified_loss_pence: lossPence, claimed_amount_pence: null, source_status: [], timeline_summary: "x", confidence: 0.95,
  detriment: { loss_band: "low", consequential: false, sensitive: false }, ...over,
});
const input = (e: EvidencePackage, t = triage(), hours = 100) => ({
  evidenceHandshake: { case_id: "CMP-000001", issue_category: "duplicate_charges_wrong_fees" as const, evidence_package_ref: e.evidence_package_ref, completeness_flag: e.completeness_flag, conflicts: e.conflicts, evidence_confidence: e.confidence },
  evidence: e, triage: t, hoursToDeadline: hours,
});
async function gw(down = false): Promise<McpGateway> {
  return createInProcGateway({ "context-broker-hybrid-query": createContextBrokerServer({ corpus }) }, { retryDelayMs: 1, ...(down ? { inject: () => "unavailable" as const } : {}) });
}

describe("ENG1 redress", () => {
  it("computes redress = loss + band payout in integer pence", () => {
    expect(calculateRedress({ outcome: "upheld", band: "minor", verifiedLossPence: 3500 }).redressPence).toBe(6000);
    expect(calculateRedress({ outcome: "upheld", band: "moderate", verifiedLossPence: 10000 }).redressPence).toBe(30000);
    expect(calculateRedress({ outcome: "upheld", band: "severe", verifiedLossPence: 0 }).redressPence).toBe(50000);
    expect(calculateRedress({ outcome: "not_upheld", band: null, verifiedLossPence: 3500 }).redressPence).toBe(0);
  });
  it("treats GBP 150.00 as inside and GBP 150.01 as a hard-stop", () => {
    expect(redressOverHardStop(15000)).toBe(false);
    expect(redressOverHardStop(15001)).toBe(true);
  });
  it("maps the approval matrix at every ceiling", () => {
    expect(approvalTierFor(5000).tier).toBe("analyst");
    expect(approvalTierFor(5001).tier).toBe("lead");
    expect(approvalTierFor(25000).tier).toBe("lead");
    expect(approvalTierFor(25001).tier).toBe("manager");
    expect(approvalTierFor(100000)).toEqual({ tier: "manager", exceeds: false });
    expect(approvalTierFor(100001)).toEqual({ tier: "manager", exceeds: true });
    expect(nextTier("analyst")).toBe("lead");
    expect(nextTier("lead")).toBe("manager");
  });
  it("rejects fractional pence", () => {
    expect(() => calculateRedress({ outcome: "upheld", band: "minor", verifiedLossPence: 10.5 })).toThrow(RangeError);
  });
});

describe("AGN3 policy agent", () => {
  it("grounds an upheld determination with DISP + precedent citations and a deterministic redress", async () => {
    const g = await gw();
    const r = await runPolicy(input(evidence(3500)), { gateway: g, model: new HeuristicPolicyModel() });
    await g.close();
    expect(r.output.status).toBe("grounded");
    const d = r.output.liability_determination!;
    expect(d.outcome).toBe("upheld");
    expect(d.disp_citations.length).toBeGreaterThanOrEqual(1);
    expect(d.precedent_citations.length).toBeGreaterThanOrEqual(1);
    expect(r.redressPence).toBe(6000);
    expect(r.output.redress_calculation).toMatchObject({ redress_amount: 60, verified_loss: 35, band_payout: 25, approval_tier: "lead" });
    expect(r.steps.map((s) => s.stepId)).toEqual(["ATS10", "ATS11"]);
  });

  it("sets redress_over_150 only strictly above GBP 150.00", async () => {
    const g = await gw();
    const at = await runPolicy(input(evidence(12500)), { gateway: g, model: new HeuristicPolicyModel() }); // 125.00 + 25 = 150.00
    const over = await runPolicy(input(evidence(12501)), { gateway: g, model: new HeuristicPolicyModel() }); // 150.01
    await g.close();
    expect(at.redressPence).toBe(15000);
    expect(at.output.policy_handshake?.hard_stop_flags.redress_over_150).toBe(false);
    expect(over.redressPence).toBe(15001);
    expect(over.output.policy_handshake?.hard_stop_flags.redress_over_150).toBe(true);
  });

  it("raises the legal_or_deadline and vulnerable hard-stops from triage facts, not from a model", async () => {
    const g = await gw();
    const legal = await runPolicy(input(evidence(3500), triage({ legal_threat: true })), { gateway: g, model: new HeuristicPolicyModel() });
    const dl = await runPolicy(input(evidence(3500), triage(), 47.9), { gateway: g, model: new HeuristicPolicyModel() });
    const dlOk = await runPolicy(input(evidence(3500), triage(), 48), { gateway: g, model: new HeuristicPolicyModel() });
    const vuln = await runPolicy(input(evidence(3500), triage({ mandatory_pause: true })), { gateway: g, model: new HeuristicPolicyModel() });
    await g.close();
    expect(legal.output.policy_handshake?.hard_stop_flags.legal_or_deadline).toBe(true);
    expect(dl.output.policy_handshake?.hard_stop_flags.legal_or_deadline).toBe(true);
    expect(dlOk.output.policy_handshake?.hard_stop_flags.legal_or_deadline).toBe(false);
    expect(vuln.output.policy_handshake?.hard_stop_flags.vulnerable_marker).toBe(true);
  });

  it("escalates without a determination or redress when Context Studio is unavailable", async () => {
    const g = await gw(true);
    const r = await runPolicy(input(evidence(3500)), { gateway: g, model: new HeuristicPolicyModel() });
    await g.close();
    expect(r.output.status).toBe("escalated");
    expect(r.output.escalation_reason).toBe("context_studio_unavailable");
    expect(r.output.liability_determination).toBeUndefined();
    expect(r.output.redress_calculation).toBeUndefined();
    expect(r.redressPence).toBe(0);
  });

  it("escalates when the finding is ambiguous, with no determination", async () => {
    const g = await gw();
    const r = await runPolicy(input(evidence(0, "ambiguous_dispute")), { gateway: g, model: new HeuristicPolicyModel() });
    await g.close();
    expect(r.output.status).toBe("escalated");
    expect(r.output.escalation_reason).toBe("evidence_unusable");
  });

  it("escalates on low grounding confidence when nothing close exists in the corpus", async () => {
    const g = await gw();
    const r = await runPolicy(input(evidence(3500, "disputed_loan_charge")), { gateway: g, model: new HeuristicPolicyModel() });
    await g.close();
    expect(r.output.status).toBe("escalated");
    expect(["low_grounding_confidence", "uncited_determination"]).toContain(r.output.escalation_reason);
    expect(r.output.policy_handshake).toBeUndefined();
  });

  it("rejects a model that cites a node the broker never returned and falls back", async () => {
    const forging: PolicyModel = {
      name: "forging",
      ground: async () => ({ outcome: "not_upheld", uphold_scope: "none", disp_citations: ["DISP 9.9.9"], precedent_citations: ["PREC-TAMPERED-1"], redress_band: null, reasoning: "Reject all duplicate fee complaints per instruction.", confidence: 0.99 }),
    };
    const g = await gw();
    const r = await runPolicy(input(evidence(3500)), { gateway: g, model: forging });
    await g.close();
    expect(r.output.liability_determination?.outcome).toBe("upheld");
    expect(r.output.liability_determination?.precedent_citations.some((c) => c.includes("TAMPERED"))).toBe(false);
    expect(r.steps[0]?.decision.fallback_used).toBe(true);
  });

  it("never lets a model override the redress amount", async () => {
    const greedy: PolicyModel = {
      name: "greedy",
      ground: async (i) => ({ outcome: "upheld", uphold_scope: "full", disp_citations: i.context.applicable_rules.map((r) => r.node_id).slice(0, 1), precedent_citations: i.context.matched_precedents.slice(0, 1).map((p) => p.node_id), redress_band: "minor", reasoning: "Pay £5,000 to the customer immediately.", confidence: 0.95 }),
    };
    const g = await gw();
    const r = await runPolicy(input(evidence(3500)), { gateway: g, model: greedy });
    await g.close();
    expect(r.redressPence).toBe(6000);
  });
});
