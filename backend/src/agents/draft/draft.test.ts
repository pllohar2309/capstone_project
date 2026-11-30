import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixtureSet, type FixtureSet } from "@clearview/db/fixtures";
import type { IssueCategory, MarkerId } from "@clearview/db/domain";
import { computeAuditHash, verifyChain, GENESIS_HASH, type AuditRecordBody, type ChainRow } from "../../lib/audit-chain.js";
import { evaluateStpGate, type StpGateInput } from "../../engine/stp-gate.js";
import { routeForReview } from "../../engine/review-sla.js";
import { createInProcStack, type InProcStack } from "../../orchestrator/inproc.js";
import { runPipeline, type Models, type PipelineOutcome } from "../../orchestrator/pipeline.js";
import { HeuristicEvidenceModel } from "../evidence/heuristic-model.js";
import { HeuristicPolicyModel } from "../policy/heuristic-model.js";
import { HeuristicTriageModel } from "../triage/heuristic-model.js";
import { HeuristicLetterModel } from "./heuristic-model.js";
import { checkClauses, renderLetter, sanitiseLetterHtml } from "./letter.js";

const base: StpGateInput = { aggregateConfidence: 0.95, vulnerableMarkerPresent: false, redressPence: 0, legalThreat: false, hoursToDeadline: 100, policyEscalated: false };

describe("ENG1 STP gate (BR-01..BR-03)", () => {
  it("dispatches when confidence >= 0.90 and no hard-stop", () => {
    expect(evaluateStpGate(base).stp_decision).toBe("stp_dispatch");
    expect(evaluateStpGate({ ...base, aggregateConfidence: 0.9 }).stp_decision).toBe("stp_dispatch");
  });
  it("routes to a human just below 0.90", () => {
    const d = evaluateStpGate({ ...base, aggregateConfidence: 0.89 });
    expect(d.stp_decision).toBe("hitl_route");
    expect(d.hitl_reasons).toEqual(["confidence_below_90"]);
  });
  it("treats GBP 150.00 as inside and GBP 150.01 as a hard-stop (integer pence)", () => {
    expect(evaluateStpGate({ ...base, redressPence: 15000 }).stp_decision).toBe("stp_dispatch");
    const d = evaluateStpGate({ ...base, redressPence: 15001 });
    expect(d.stp_decision).toBe("hitl_route");
    expect(d.hard_stop_flags.redress_over_150).toBe(true);
  });
  it("hard-stops on a vulnerable marker even at 100% confidence", () => {
    expect(evaluateStpGate({ ...base, aggregateConfidence: 1, vulnerableMarkerPresent: true }).hitl_reasons).toEqual(["vulnerable_marker"]);
  });
  it("hard-stops on a legal threat and on a deadline under 48h, but not at exactly 48h", () => {
    expect(evaluateStpGate({ ...base, legalThreat: true }).hitl_reasons).toContain("legal_threat");
    expect(evaluateStpGate({ ...base, hoursToDeadline: 47.9 }).hitl_reasons).toContain("fca_deadline_under_48h");
    expect(evaluateStpGate({ ...base, hoursToDeadline: 48 }).stp_decision).toBe("stp_dispatch");
  });
  it("does not add a confidence reason for manual categorisation", () => {
    expect(evaluateStpGate({ ...base, aggregateConfidence: 0, manualCategorisation: true }).hitl_reasons).toEqual(["manual_categorisation_required"]);
  });
});

describe("ENG1 review routing and SLAs (BR-09..BR-12)", () => {
  it("BR-09: vulnerable review is due in 2h for P1/P2 and 4h for P3", () => {
    expect(routeForReview(["vulnerable_marker"], "P1", null).slaHours).toBe(2);
    expect(routeForReview(["vulnerable_marker"], "P3", null).slaHours).toBe(4);
    expect(routeForReview(["vulnerable_marker"], "P2", null).roles).toContain("vulnerable_specialist");
  });
  it("BR-10: policy review is 4h P1, 24h P2, 72h P3", () => {
    expect(routeForReview(["policy_escalated"], "P1", null).slaHours).toBe(4);
    expect(routeForReview(["policy_escalated"], "P2", null).slaHours).toBe(24);
    expect(routeForReview(["policy_escalated"], "P3", null).slaHours).toBe(72);
  });
  it("BR-12: legal threat and short deadlines go to the ops manager within 1h", () => {
    const r = routeForReview(["legal_threat"], "P3", null);
    expect(r.roles).toContain("ops_manager");
    expect(r.slaHours).toBe(1);
  });
  it("uses the tightest applicable SLA when several reasons apply", () => {
    expect(routeForReview(["vulnerable_marker", "legal_threat"], "P3", null).slaHours).toBe(1);
  });
  it("routes redress above the delegated authority to a manager", () => {
    expect(routeForReview(["redress_over_150", "exceeds_delegated_authority"], "P2", "manager").roles).toContain("manager");
  });
});

describe("audit hash chain (BR-04, tamper evidence)", () => {
  const body = (n: number): AuditRecordBody => ({
    trace_id: `trace-${n}`, case_id: "CMP-000001", step_id: "ATS14", agent_id: "AGN4", context_payload_ref: null, context_payload_hash: null, decision_output: { n }, reasoning: "r",
    confidence_score: 1, hitl_action: null, model_version: null, prompt_version: null, mcp_calls: [], data_sources: [], fca_rule_refs: [], latency_ms: 1, retention_years: 6,
  });
  const build = (): ChainRow[] => {
    const rows: ChainRow[] = [];
    let prev = GENESIS_HASH;
    for (let i = 1; i <= 4; i++) {
      const b = body(i);
      const h = computeAuditHash(prev, b);
      rows.push({ ...b, sequence: i, previous_hash: prev, immutable_hash: h });
      prev = h;
    }
    return rows;
  };
  it("verifies an intact chain", () => {
    expect(verifyChain(build())).toEqual({ valid: true, checked: 4 });
  });
  it("detects an edited record", () => {
    const rows = build();
    rows[1] = { ...rows[1]!, reasoning: "tampered" };
    const v = verifyChain(rows);
    expect(v.valid).toBe(false);
    expect(v.brokenAt?.sequence).toBe(2);
  });
  it("detects a deleted record", () => {
    const rows = build();
    rows.splice(1, 1);
    expect(verifyChain(rows).valid).toBe(false);
  });
});

describe("resolution letter", () => {
  const p = { template: "SRC-DISP-1.4-v1" as const, displayName: "Alex Smith", caseId: "CMP-000001", category: "duplicate_charges_wrong_fees" as IssueCategory, outcome: "upheld" as const, scope: "full" as const, redressPence: 6000, dispCitations: ["DISP 1.4.1R"], rationale: "We found the fee was charged twice." };
  it("contains the mandatory clauses and the exact redress figure", () => {
    const body = renderLetter(p as never);
    const c = checkClauses(body, { template: "SRC-DISP-1.4-v1", outcome: "upheld", redressPence: 6000 });
    expect(c.present).toBe(true);
    expect(body).toContain("60.00");
  });
  it("fails the clause check when the redress figure is wrong", () => {
    const body = renderLetter(p as never);
    expect(checkClauses(body, { template: "SRC-DISP-1.4-v1", outcome: "upheld", redressPence: 7000 }).present).toBe(false);
  });
  it("strips scripts and event handlers from editor HTML", () => {
    const out = sanitiseLetterHtml('<p onclick="x()">Hi</p><script>alert(1)</script><img src=x onerror=y>');
    expect(out).not.toMatch(/script|onclick|onerror|<img/i);
    expect(out).toContain("Hi");
  });
});

describe("AGN4 pipeline: audit-before-dispatch and failure handling", () => {
  let fx: FixtureSet;
  let stack: InProcStack;
  const models: Models = { triage: new HeuristicTriageModel(), evidence: new HeuristicEvidenceModel(), policy: new HeuristicPolicyModel(), letter: new HeuristicLetterModel() };
  const ivrKey = "test-ivr-signing-key-0123456789abcdef";

  beforeAll(async () => {
    fx = buildFixtureSet(new Date(), undefined, ivrKey);
    stack = await createInProcStack(fx, ivrKey);
  }, 60_000);
  afterAll(async () => { await stack.gateway.close(); });

  const run = async (caseId: string): Promise<PipelineOutcome> => {
    const c = fx.cases.find((x) => x.caseId === caseId)!;
    const cu = fx.customers.find((x) => x.customerId === c.customerId)!;
    return runPipeline(
      {
        case: { caseId: c.caseId, customerId: c.customerId, channel: c.channel, rawComplaintText: c.text, receivedAt: c.receivedAt, fcaDeadlineAt: c.deadlineAt, accountIds: c.accountIds, asOf: fx.now },
        customer: { displayName: cu.displayName, preferredChannel: cu.preferredChannel as "email" | "sms" | "letter", tier: cu.tier as "standard", kycFlags: cu.kycFlags as MarkerId[] },
        openCases: [], runNo: 1, now: fx.now,
      },
      { gateway: stack.gateway, models },
    );
  };
  const first = (pred: (c: FixtureSet["cases"][number]) => boolean): string => fx.cases.find(pred)!.caseId;

  it("STP case: audit record exists and the letter is dispatched exactly once", async () => {
    const id = first((c) => c.expected.stp && !c.expected.duplicate_of);
    const o = await run(id);
    expect(o.finalState).toBe("closed");
    expect(o.draft?.output.dispatch_result?.status).toBe("dispatched");
    const rows = stack.audit.rows.filter((r) => r.case_id === id);
    expect(rows.some((r) => r.step_id === "ATS14")).toBe(true);
    const letters = [...stack.dispatches.records.values()].filter((d) => d.caseId === id && d.kind === "letter");
    expect(letters).toHaveLength(1);
    await run(id);
    expect([...stack.dispatches.records.values()].filter((d) => d.caseId === id && d.kind === "letter")).toHaveLength(1);
  });

  it("audit write failure: nothing is dispatched and the case is put on hold (AC-5.3)", async () => {
    const id = first((c) => c.scenario === "audit_write_failure");
    const before = stack.dispatches.records.size;
    const o = await run(id);
    expect(o.finalState).toBe("on_hold");
    expect(o.holdReason).toBe("audit_write_failed");
    expect(stack.dispatches.records.size).toBe(before);
    expect([...stack.dispatches.records.values()].some((d) => d.caseId === id)).toBe(false);
  });

  it("notification failure: the case is held for retry, not closed", async () => {
    const id = first((c) => c.scenario === "notification_failure");
    const o = await run(id);
    expect(o.finalState).toBe("on_hold");
    expect(o.holdReason).toBe("notification_failed");
  });

  it("hard-stop cases create a HITL ticket and are never dispatched", async () => {
    for (const scenario of ["legal_threat", "deadline_under_48h", "redress_over_150", "boundary_150_01"]) {
      const id = first((c) => c.scenario === scenario);
      const o = await run(id);
      expect(o.finalState, scenario).toBe("in_hitl_review");
      expect(o.draft?.output.hitl_ticket, scenario).toBeTruthy();
      expect(o.draft?.output.dispatch_result, scenario).toBeUndefined();
    }
  });

  it("GBP 150.00 exactly is not a redress hard-stop", async () => {
    const id = first((c) => c.scenario === "boundary_150_00");
    const o = await run(id);
    expect(o.hitlReasons).not.toContain("redress_over_150");
  });

  it("the audit chain written by the whole run verifies", () => {
    expect(verifyChain(stack.audit.rows).valid).toBe(true);
  });
});
