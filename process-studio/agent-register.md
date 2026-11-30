# Agent Register

## Agents

| ID | Agent | Status | Owned steps | Zone | Responsibility |
| --- | --- | --- | --- | --- | --- |
| AGN1 | Triage Agent | build | ATS1–ATS7 | AMBER (via ATS5) | Intake, validate/dedup, classify intent, score sentiment and channel weight, detect vulnerability markers, assign SLA tier, and route. |
| AGN2 | Evidence Agent | build | ATS8, ATS9 | GREEN | Query the four systems of record and reconcile a timeline-ordered evidence package with provenance. |
| AGN3 | Policy Agent | build | ATS10, ATS11 | AMBER | Ground an upheld/not-upheld liability determination in cited FCA DISP rules and precedent, then calculate compliant redress. |
| AGN4 | Draft Agent | build | ATS12, ATS13, ATS14 | AMBER (via ATS12) | Evaluate STP eligibility and HITL hard-stops, generate the resolution letter, write the audit trail, and dispatch or escalate. |
| ENG1 | Deterministic Rule Engine | build | ATS1, ATS2, ATS6, ATS7, ATS8, ATS11, ATS12, ATS14 | GREEN/AMBER | Execute all rule, lookup, calculation, routing, gating, and posting logic deterministically; never calls an LLM. |

## AGN1 — Triage Agent

**Responsibility:** `source-stated` — convert a raw inbound complaint from any of five channels into a validated, classified, SLA-prioritised, correctly routed case with vulnerability markers surfaced.

**Inputs:**
- `raw_complaint_text` (str) — verbatim complaint body or transcript, normalised across channel.
- `channel` (enum(call_centre, branch, mobile_app, email, social_media)) — origin channel.
- `customer_id` (str) — customer identifier.
- `fsc_case_index` (dict) [synthesized] — existing case index used for dedup/validation.

**Outputs:**
- `case_record` (CanonicalCaseRecord) — validated, deduplicated case.
- `issue_category` (enum — 6 taxonomy classes) — assigned category.
- `sentiment_score` (int, 0–100) — channel-weighted sentiment.
- `vulnerability_flags` ([VulnerabilityMarker]) — markers from the 13 FCA Consumer Duty categories.
- `sla_tier` (enum(P1, P2, P3)) — priority tier.
- `routing_decision` (str) — owning-team route.
- `triage_handshake` (TriageHandshake) — handoff payload to AGN2.

**Business constraints:** ATS5 is a mandatory HITL pause — a detected vulnerability marker forces human review and blocks autonomous dispatch regardless of downstream confidence. Ambiguous markers default to flag-and-pause, never suppress (BR-01).

**Handoff:** emits `triage_handshake` consumed by AGN2.

## AGN2 — Evidence Agent

**Responsibility:** `source-stated` — assemble a complete, reconciled, grounded evidence package from all four systems of record.

**Inputs:**
- `triage_handshake` (TriageHandshake) — case ID, category, customer ID, account IDs.

**Outputs:**
- `evidence_package` (EvidencePackage) — reconciled, chronologically ordered evidence with source provenance and data-quality annotations.
- `completeness_flag` (enum(complete, partial)) — whether any source-system query failed.
- `evidence_handshake` (EvidenceHandshake) — handoff payload to AGN3.

**Business constraints:** read-only across all four systems; every evidence item must cite its source system and record ID (BR-05); unresolved cross-system conflicts are annotated, never fabricated. A failed source query degrades to a partial package with explicit gap annotation and lowers aggregate confidence.

**Handoff:** emits `evidence_handshake` consumed by AGN3.

## AGN3 — Policy Agent

**Responsibility:** `source-stated` — produce a defensible, precedent-grounded liability determination and calculated redress amount.

**Inputs:**
- `evidence_handshake` (EvidenceHandshake) — reconciled evidence package and case context.
- `disp_corpus` (via `context-broker-hybrid-query`) — FCA DISP rules and upheld precedents.

**Outputs:**
- `liability_determination` (LiabilityDetermination) — upheld/not-upheld with ≥1 DISP rule citation and ≥1 precedent citation.
- `redress_amount` (decimal) — payout on the £25/£200/£500 scale.
- `approval_tier` (enum(analyst, lead, manager)) — delegated authority tier.
- `grounding_confidence` (float) — retrieval/grounding confidence.
- `policy_handshake` (PolicyHandshake) — handoff payload to AGN4.

**Business constraints:** no liability assertion without a cited DISP rule and precedent (BR-06, hallucination gate); redress must conform to the £25/£200/£500 scale and the delegated approval matrix (BR-07, BR-08); ATS10 and ATS11 are AMBER and remain so by regulatory mandate. If Context Studio is unavailable, the agent must not produce an ungrounded determination — it escalates.

**Handoff:** emits `policy_handshake` consumed by AGN4.

## AGN4 — Draft Agent

**Responsibility:** `source-stated` — determine STP eligibility, generate the resolution communication, write the audit trail, and dispatch or escalate.

**Inputs:**
- `policy_handshake` (PolicyHandshake) — liability, redress, approval tier, confidence.
- `vulnerability_flags` ([VulnerabilityMarker]) — propagated from ATS5.
- `legal_deadline_flags` (dict) — legal-threat and FCA-deadline signals.
- `customer_profile` (dict) — name, preferred channel, vulnerability flag for tone.

**Outputs:**
- `stp_decision` (enum(stp_dispatch, hitl_route)) — STP/HITL gate outcome with triggered hard-stop(s).
- `resolution_letter` (ResolutionLetter) — FCA DISP-compliant SRC or final-response letter.
- `dispatch_result` (DispatchResult) OR `hitl_ticket` (HitlTicket) — one or the other.
- `audit_entry` (AuditRecord) — mandatory immutable trace.

**Business constraints:** STP only when aggregate confidence ≥ 90% AND no hard-stop fires (BR-02); the three hard-stops block autonomous dispatch (BR-03); the `> £150` test is a strict deterministic comparison; a mandatory `audit-logger` write precedes any dispatch and a failed write hard-blocks the case (BR-04, BR-09).

**Handoff:** terminal agent; closes the case (STP) or routes to the Monitoring Workbench (HITL), always after an audit write.

## ENG1 — Deterministic Rule Engine

**Responsibility:** `source-stated` — execute all rule/lookup/calculation/routing/gating/posting logic at the 99.9% reliability target with zero LLM cost. Owns SLA tiering (ATS6), routing (ATS7), evidence query orchestration (ATS8), redress calculation (ATS11), the STP/HITL gate (ATS12), and the audit write (ATS14). Never calls an LLM. Rule definitions live in `business-rules.md`.

## Downstream Notes

Each entry is source material for downstream method adapters, not a pre-generated method artifact. The AGN1 → AGN2 → AGN3 → AGN4 handshake payloads are defined as contracts in `data-contracts.md`; downstream methods must preserve the field names and the mandatory ordering (triage → evidence → policy → draft, with the audit write terminal on every path).
