# Implementation Brief

## Objective

Build the end-to-end agentic complaints management workflow for Clearview Retail Bank plc that ingests retail banking complaints across five channels, triages and prioritises them, gathers cross-system evidence, grounds a liability and redress decision in FCA DISP policy and precedent, and either dispatches a resolution letter via straight-through processing or routes the case to a human reviewer. The target outcome is to achieve ≥90% confidence straight-through processing across a 50,000+ monthly complaint volume while eliminating the 40% first-triage mis-routing rate, catching vulnerable customers at intake, and defending the statutory FCA DISP deadlines whose breach exposed the bank to £12M in FCA fines in 2026 (`source-stated`).

## Scope

The build scope is **Full tier** (`user-decided`): all four agents (AGN1 Triage, AGN2 Evidence, AGN3 Policy, AGN4 Draft) plus the Deterministic Rule Engine, the full end-to-end AGN1 → AGN2 → AGN3 → AGN4 orchestration, the STP gate (≥90% confidence), and all three mandatory HITL hard-stops. In scope: the four built MCP tools, Context Studio integration via `context-broker-hybrid-query`, the four mocked legacy systems, and the full Next.js 15 Monitoring Workbench web app. Deferred scope (production connectivity, Control Tower wiring, external ombudsman handoff) is recorded in `scope-decisions.md`.

## Target Users and Primary Workflows

- **Complaints Operations analysts, leads, supervisors, and managers** — operate and oversee the workflow through the Monitoring Workbench web app; review and clear the three mandatory HITL hard-stops; approve, modify, re-triage, or escalate cases.
- **Vulnerable Customer Specialist (Consumer Duty team)** — confirms or rejects AI-surfaced vulnerability markers at the ATS5 mandatory pause.
- **Compliance / audit roles** — read the tamper-proof audit trail for regulatory defensibility.

Primary workflow (`source-stated`): intake → triage/classify/prioritise/route (AGN1) → cross-system evidence assembly (AGN2) → DISP-grounded liability + redress (AGN3) → STP/HITL gate, letter generation, audit write, and dispatch-or-escalate (AGN4).

## Build Tier and Acceptance Intent

Build tier is **Full** (`user-decided`). Acceptance intent is functional and observable:

- A complaint runs end to end through AGN1 → AGN2 → AGN3 → AGN4 against the seeded 300-complaint fixture set.
- The STP gate dispatches autonomously only when aggregate confidence ≥ 90% **and** none of the three hard-stops fire; otherwise the fully-assembled case routes to the Monitoring Workbench.
- All three HITL hard-stops block autonomous dispatch when triggered: vulnerable customer marker (ATS5), calculated redress > £150 (ATS11), and legal threat / FCA deadline < 48h (ATS12).
- The Policy Agent asserts no liability determination without at least one cited FCA DISP rule and at least one cited precedent.
- Every case — STP or HITL — terminates in a mandatory `audit-logger` write before close; no case closes without an immutable trace.
- The Monitoring Workbench exposes live KPI cards, a filterable complaint table, a step-by-step agent execution monitor, the audit trail viewer, an inline resolution letter editor, and the Human Validation Panel actions.

## Build Constraints

- `source-stated`: the three mandatory HITL escalation hard-stops are non-negotiable regulatory controls and must be enforced programmatically, not by model judgement.
- `source-stated`: the Policy Agent operates under a strict grounding contract — no determination without a cited DISP rule and precedent.
- `source-stated`: the `> £150` redress threshold is a strict deterministic comparison (an engineered boundary case at £150.01 must trigger supervisor approval).
- `source-stated`: mandatory `audit-logger` write precedes any dispatch; a failed audit write hard-blocks the case.
- `source-stated`: FCA DISP 1.4 requires a Summary Resolution Communication within 3 business days; DISP 1.6 requires a final response within 8 weeks; Consumer Duty requires detection and protection across 13 vulnerability markers.
- `source-stated`: evidence retrieval is read-only; no autonomous action on customer accounts.
- `user-decided`: the four legacy core systems (Temenos T24, FIS CAMS, Salesforce FSC, Verint IVR) are mocked with realistic fixtures; Context Studio is integrated via the `context-broker-hybrid-query` MCP tool; all four MCP tools are built.
- Reliability posture (Full tier, `source-stated`): the deterministic backbone targets 99.9% reliability; GREEN AI steps (ATS3, ATS4, ATS9, ATS13) are promotable only after sustaining > 97% eval reliability for their step; the Policy Agent must sustain 100% grounding citation coverage. These targets are preserved as build constraints because the blueprint includes the eval infrastructure (the 142-case eval plan) to measure them. ATS5 and ATS10 remain AMBER by regulatory mandate regardless of eval maturity.
- Downstream App Kit methods own method-native specification, plan, task, and checklist artifacts derived from this brief.
