# Risk Register — Complaints Management

> Generated from blueprint guardrails (X.3.7), error handling (X.3.8), HITL (X.1.4), data products (X.1.5), and context payloads (X.2.1). Uses STRIDE + a GenAI category. Likelihood / impact are seed values from `risk_taxonomy.md` — refine for client context.

## Summary

- Total risks: **26** (4 OPEN, 22 with documented mitigation)

| Category | Count |
| --- | ---: |
| Spoofing | 0 |
| Tampering | 0 |
| Repudiation | 1 |
| Information Disclosure | 8 |
| Denial of Service | 10 |
| Elevation of Privilege | 1 |
| GenAI-Specific | 6 |

## Top residual risks

| ID | Category | Risk | L × I | Status |
| --- | --- | --- | ---: | --- |
| GEN-01 | GenAI-Specific | No pre-filters defined — raw input reaches the model unvalidated. | 5×4=20 | OPEN |
| INF-07 | Information Disclosure | Raw PII / financial data in prompt persists in provider logs or is captured in transit. | 4×4=16 | MITIGATED |
| DOS-01 | Denial of Service | No circuit breakers — cost / latency runaway cannot be contained. | 4×4=16 | OPEN |
| GEN-02 | GenAI-Specific | No post-validators — outputs flow to downstream actions without verification. | 4×4=16 | OPEN |
| GEN-03 | GenAI-Specific | Rubber-stamp override by Vulnerable Customer Specialist (Consumer Duty team) at step ATS5 — agent error propagates with human cover. | 4×4=16 | MITIGATED |

## Spoofing

_No spoofing risks seeded from the blueprint. Add manually if applicable._

## Tampering

_No tampering risks seeded from the blueprint. Add manually if applicable._

## Repudiation

| ID | Risk | Source | L | I | Residual | Mitigation | Owner | Status |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| REP-01 | Insufficient audit evidence for access to regulated data products — attribution gap. | X.1.5 + X.2.3 | 2 | 3 | 6 | Ensure X.2.3 Audit Trace covers every data-product read with principal + purpose. | Data Governance | MITIGATED |

## Information Disclosure

| ID | Risk | Source | L | I | Residual | Mitigation | Owner | Status |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| INF-01 | Canonical Complaint Case Record (DPS1) (class: PII, Financial) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 5 | 15 | Retention 7 years; access governance per X.2.3 (see blueprint §X.1.5) | Head of Complaints Operations (DPS1) | MITIGATED |
| INF-02 | Customer 90-Day Transaction & Fee Ledger (DPS2) (class: Financial, PII) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 5 | 15 | Retention 7 years; access governance per X.2.3 (see blueprint §X.1.5) | Head of Core Banking Operations (DPS2) | MITIGATED |
| INF-03 | Card Dispute & Authorisation Record (DPS3) (class: Financial, PII) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 5 | 15 | Retention 7 years; access governance per X.2.3 (see blueprint §X.1.5) | Head of Cards & Payments (DPS3) | MITIGATED |
| INF-04 | Customer Interaction & Vulnerability Profile (DPS4) (class: PII, Special Category (health/financial vulnerability)) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 5 | 15 | Retention 7 years; access governance per X.2.3 (see blueprint §X.1.5) | Consumer Duty Lead (DPS4) | MITIGATED |
| INF-05 | FCA DISP Policy & Precedent Knowledge Graph (DPS5) (class: Non-regulated (reference data)) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 4 | 12 | Retention 10 years; access governance per X.2.3 (see blueprint §X.1.5) | Complaints Compliance Manager (DPS5) | MITIGATED |
| INF-06 | Tamper-Proof Complaint Audit Trail (DPS6) (class: Financial, PII, Regulatory Evidence) leaks via prompt, log, or output. | X.1.5 Data Products | 3 | 5 | 15 | Retention 10 years; access governance per X.2.3 (see blueprint §X.1.5) | Chief Compliance Officer (DPS6) | MITIGATED |
| INF-07 | Raw PII / financial data in prompt persists in provider logs or is captured in transit. | X.2.1 Context Payloads | 4 | 4 | 16 | Redact PII before inference; prefer tokenization; enforce provider data-retention agreements. | Data Governance | MITIGATED |
| INF-08 | Context window includes historical data beyond the data-product retention window. | X.2.1 + X.1.5 | 3 | 3 | 9 | Clip context to the retention window; document in X.2.2 session-memory policy. | Platform Engineering | MITIGATED |

## Denial of Service

| ID | Risk | Source | L | I | Residual | Mitigation | Owner | Status |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| DOS-01 | No circuit breakers — cost / latency runaway cannot be contained. | X.3.7 (missing) | 4 | 4 | 16 |  | SRE | OPEN |
| DOS-02 | Classification latency (p50/p95/p99), category confidence distribution, vulnerability detection rate, first-triage routing accuracy, token/cost per case, tool call success rate in AGN1 — Triage Agent (model unavailability). | X.3.8 Error Handling | 3 | 4 | 12 | Monitoring Workbench — Triage Health panel; Control Tower routing-accuracy trend (see blueprint §X.3.8) | AGN1 — Triage Agent owner | MITIGATED |
| DOS-03 | Per-system (T24/CAMS/FSC/IVR) query success rate & latency, evidence-package completeness, reconciliation conflict rate, partial-package rate, token/cost per case in AGN2 — Evidence Agent (model unavailability). | X.3.8 Error Handling | 3 | 4 | 12 | Monitoring Workbench — Evidence Integration panel; per-connector health grid (see blueprint §X.3.8) | AGN2 — Evidence Agent owner | MITIGATED |
| DOS-04 | Grounding citation coverage (must be 100%), determination confidence distribution, hallucination/uncited-assertion rate, precedent-store availability, token/cost per case, decision stability in AGN3 — Policy Agent (model unavailability). | X.3.8 Error Handling | 3 | 4 | 12 | Control Tower — Policy Compliance panel; DISP citation-coverage gauge (see blueprint §X.3.8) | AGN3 — Policy Agent owner | MITIGATED |
| DOS-05 | STP rate, aggregate-confidence distribution, HITL hard-stop trigger counts (by type), audit-write success rate (must be 100%), dispatch success/duplicate rate, letter template-conformance rate, cost per case in AGN4 — Draft Agent (model unavailability). | X.3.8 Error Handling | 3 | 4 | 12 | Control Tower — STP & HITL panel; audit-integrity gauge; escalation-volume trend (see blueprint §X.3.8) | AGN4 — Draft Agent owner | MITIGATED |
| DOS-06 | Rule execution latency, SLA-tier assignment distribution, redress-calc conformance, HITL-gate decision counts, audit-write throughput, rule-error rate in Deterministic Rule Engine (model unavailability). | X.3.8 Error Handling | 3 | 4 | 12 | Control Tower — Deterministic Backbone panel; end-to-end cycle-time (<2 min) SLA widget (see blueprint §X.3.8) | Deterministic Rule Engine owner | MITIGATED |
| DOS-07 | HITL queue depth exceeds Vulnerable Customer Specialist (Consumer Duty team) capacity for step ATS5; items time out without review. | X.1.4 HITL | 3 | 3 | 9 | SLA 2 hours for P1/P2, 4 hours for P3 + override rules (see blueprint §X.1.4) | Vulnerable Customer Specialist (Consumer Duty team) | MITIGATED |
| DOS-08 | HITL queue depth exceeds Complaints Lead Analyst capacity for step ATS10; items time out without review. | X.1.4 HITL | 3 | 3 | 9 | SLA 4 hours (P1), 24 hours (P2), 72 hours (P3) within statutory window + override rules (see blueprint §X.1.4) | Complaints Lead Analyst | MITIGATED |
| DOS-09 | HITL queue depth exceeds Supervisor / Lead (per Delegated Redress Approval Matrix) capacity for step ATS11; items time out without review. | X.1.4 HITL | 3 | 3 | 9 | SLA 4 hours (P1), 24 hours (P2) + override rules (see blueprint §X.1.4) | Supervisor / Lead (per Delegated Redress Approval Matrix) | MITIGATED |
| DOS-10 | HITL queue depth exceeds Complaints Operations Manager (Monitoring Workbench) capacity for step ATS12; items time out without review. | X.1.4 HITL | 3 | 3 | 9 | SLA 1 hour for legal-threat and < 48h-deadline cases; 4 hours otherwise + override rules (see blueprint §X.1.4) | Complaints Operations Manager (Monitoring Workbench) | MITIGATED |

## Elevation of Privilege

| ID | Risk | Source | L | I | Residual | Mitigation | Owner | Status |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| EOP-01 | No compliance gates — regulated actions may progress without approval. | X.3.7 (missing) | 3 | 5 | 15 |  | Compliance / Risk | OPEN |

## GenAI-Specific

| ID | Risk | Source | L | I | Residual | Mitigation | Owner | Status |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| GEN-01 | No pre-filters defined — raw input reaches the model unvalidated. | X.3.7 (missing) | 5 | 4 | 20 |  | Security Engineering | OPEN |
| GEN-02 | No post-validators — outputs flow to downstream actions without verification. | X.3.7 (missing) | 4 | 4 | 16 |  | Platform Engineering | OPEN |
| GEN-03 | Rubber-stamp override by Vulnerable Customer Specialist (Consumer Duty team) at step ATS5 — agent error propagates with human cover. | X.1.4 HITL | 4 | 4 | 16 | Authority: Approve / reject / modify marker set; escalate to Consumer Duty Lead; sampled QA of approvals (see blueprint §X.1.4) | Vulnerable Customer Specialist (Consumer Duty team) | MITIGATED |
| GEN-04 | Rubber-stamp override by Complaints Lead Analyst at step ATS10 — agent error propagates with human cover. | X.1.4 HITL | 4 | 4 | 16 | Authority: Approve / reject / modify liability band; escalate to Complaints Manager; sampled QA of approvals (see blueprint §X.1.4) | Complaints Lead Analyst | MITIGATED |
| GEN-05 | Rubber-stamp override by Supervisor / Lead (per Delegated Redress Approval Matrix) at step ATS11 — agent error propagates with human cover. | X.1.4 HITL | 4 | 4 | 16 | Authority: Approve / reject / modify amount; escalate above own delegated limit; sampled QA of approvals (see blueprint §X.1.4) | Supervisor / Lead (per Delegated Redress Approval Matrix) | MITIGATED |
| GEN-06 | Rubber-stamp override by Complaints Operations Manager (Monitoring Workbench) at step ATS12 — agent error propagates with human cover. | X.1.4 HITL | 4 | 4 | 16 | Authority: Approve STP dispatch / route to manual handling / escalate to Legal or FOS; sampled QA of approvals (see blueprint §X.1.4) | Complaints Operations Manager (Monitoring Workbench) | MITIGATED |

## Next Steps

1. Review seeded L / I against client-specific context; use the rubric in `risk_taxonomy.md`.
2. Assign real owners — replace `TBD` placeholders.
3. Close every `OPEN` row — either add a mitigation to the blueprint or formally accept the risk.
4. Load the CSV into your GRC tool for tracking.
