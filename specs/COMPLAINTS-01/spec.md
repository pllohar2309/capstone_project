# Feature Specification COMPLAINTS-01 - Agentic Complaints Management

Status: FROZEN for implementation. Source: `process-studio/` blueprint + `ent-app-kit/payload/*`. The *what and why*; the *how* is in `plan.md`.

## 1. Problem
Clearview Retail Bank plc handles 50,000+ complaints/month across 5 channels. Manual handling causes 7-10 day resolution,
40% first-triage mis-routing, 60%+ analyst time on evidence gathering, GBP 48 cost-per-case, inconsistent redress, missed
vulnerable customers (~14% of volume) and GBP 12M FCA DISP fine exposure in 2026.

## 2. Users
| Persona | Role id | Needs |
| --- | --- | --- |
| Complaints Analyst | `analyst` | review cases; approve redress up to GBP 50 |
| Complaints Lead | `lead` | approve redress up to GBP 250; confirm markers |
| Complaints Manager | `manager` | approve redress up to GBP 1,000 |
| Vulnerable Customer Specialist | `vulnerable_specialist` | confirm/reject/modify AI-surfaced markers (ATS5) |
| Complaints Operations Manager | `ops_manager` | clear legal-threat and deadline < 48h hard-stops (ATS12); sees KPIs |
| Compliance / Audit | `compliance` | read-only audit trail and hash-chain verification |

## 3. User stories and acceptance criteria
**US-1 Pipeline.** As the bank I want each complaint to run AGN1 -> AGN2 -> AGN3 -> AGN4 so that it is triaged, evidenced, grounded and drafted in under 2 minutes.
- AC-1.1 A complaint runs end to end against the 300 seeded complaints; each handshake validates against its JSON Schema.
- AC-1.2 End-to-end latency per case is recorded; the heuristic provider completes < 2 min (target p95 < 10 s).
- AC-1.3 Case states follow `intake -> triaged -> evidence_assembled -> policy_determined -> stp_gate -> (dispatched | in_hitl_review) -> closed`, plus `on_hold`, `escalated`.

**US-2 Triage (AGN1).** Classify into 6 categories, score sentiment (0-100, channel weighted), detect 13 Consumer Duty markers, assign SLA P1/P2/P3, route.
- AC-2.1 Category accuracy >= 93%; first-triage routing accuracy >= 95%; vulnerable marker recall >= 98% on the ground-truth set.
- AC-2.2 Any marker (confirmed or borderline) sets `mandatory_pause=true`; this propagates and forces HITL at ATS12.
- AC-2.3 Duplicate open case for same customer + account + category inside the dedup window is flagged and not re-created (ATS2).

**US-3 Evidence (AGN2).** Query four systems via TOL1 in parallel, reconcile into a timeline-ordered package.
- AC-3.1 Every item has `source_system` and `record_id`; items without are rejected (BR-05).
- AC-3.2 Per-query timeout -> retry twice -> `failed`; package becomes `partial` with gap annotation and lowered confidence.
- AC-3.3 Read-only; T24 window <= 90 days; PII masked.

**US-4 Policy (AGN3).** Ground liability in DISP rules + precedent via TOL2; calculate redress deterministically.
- AC-4.1 100% of upheld/not-upheld determinations carry >= 1 DISP citation and >= 1 precedent citation.
- AC-4.2 Context Studio outage or low grounding confidence (< 0.80) -> escalation, no determination asserted, no redress calculated.
- AC-4.3 `redress = verified_loss + band_payout` where `band_payout in {25, 200, 500}` (Minor/Moderate/Severe). Band derives from the grounded precedent (open question default).
- AC-4.4 Approval tier from matrix: analyst <= 50, lead <= 250, manager <= 1000.

**US-5 Draft (AGN4).** Gate STP, draft letter, audit, dispatch or route.
- AC-5.1 STP only if `aggregate_confidence >= 0.90` and no hard-stop. Otherwise the fully assembled case is routed to the workbench.
- AC-5.2 Letter uses SRC (DISP 1.4) if within 3 business days of receipt else final response (DISP 1.6) and contains mandatory FOS wording and the exact redress figure.
- AC-5.3 No dispatch without a successful audit write; audit failure -> case `on_hold`, nothing sent.
- AC-5.4 Idempotency key prevents duplicate dispatch.

**US-6 Monitoring Workbench.** Next.js 15 + Carbon.
- AC-6.1 Dashboard KPI cards: Total Active Cases, In-Flight Pipeline, P1 Breach Risk, Avg Redress Payout, STP Rate %, HITL queue depth, deadline-at-risk.
- AC-6.2 Complaint table filters: status, priority, channel, sentiment, vulnerability, category; search; pagination.
- AC-6.3 Agent Execution Monitor: ATS1-ATS14 with agent, status, latency, confidence, hard-stop flags, MCP calls.
- AC-6.4 Audit Trail viewer: reasoning, MCP calls, data sources, FCA rule refs, hash-chain verify.
- AC-6.5 Human Validation Panel: Uphold/Partial/Reject view with confidence, DISP citation, redress, reasoning; redress override with mandatory justification; inline rich-text letter editor; actions Approve & Dispatch, Request Agent Re-triage, Escalate to Investigations.
- AC-6.6 Auto alerts: vulnerable customer detected, legal threat, FCA deadline < 48h, redress > GBP 150.
- AC-6.7 Approve is blocked while markers are `pending`; role ceilings enforced server-side (BR-08 auto-escalates one tier).
- AC-6.8 Review SLA breach (BR-09..12) moves case to `on_hold` and escalates.

**US-7 Audit.** Hash-chained append-only AuditRecord per step; `immutable_hash = SHA-256(prev_hash || canonical_json(record))`.
- AC-7.1 UPDATE/DELETE on audit rows is rejected by the database. AC-7.2 Hash chain verification endpoint detects tampering.

## 4. Mandatory fixtures (300 synthetic complaints)
Distribution per SOP: 28/22/18/15/10/7% across six categories; five channels; >= 14% vulnerable; >= 1 each of: positive STP,
vulnerable hard-stop, redress > 150 incl. GBP 150.01 boundary, legal threat, deadline < 48h, partial evidence, no-close precedent,
Context Studio outage, prompt-injection attempt. See `evaluation/test-matrix.md`.

## 5. Assumptions (recorded, reviewable)
1. The 13 Consumer Duty marker identities are not enumerated in the source. They are defined here from the four FCA FG21/1 driver groups (health, life_event, resilience, capability) - see `data-model.md`.
2. Redress = verified financial loss + band payout. This reconciles BR-07's GBP 25/200/500 scale with source examples (GBP 35 refund + GBP 25 goodwill = GBP 60; GBP 175; GBP 150.01).
3. Sentiment 0 = most negative, 100 = most positive.
4. Hybrid retrieval = hashed-TF-IDF cosine + graph linkage over a seeded corpus (2,400 upheld + 240 not-upheld reference precedents, DISP rules, Consumer Duty nodes), because no live Context Studio endpoint is available in the build environment.
5. LLM steps (ATS3/4/5/9/10/13) run through a provider interface. Default `heuristic` provider is deterministic and offline; `openai-compatible` uses the prompt contracts in `agents/prompts`.
6. Review roles are asserted by a dev persona login. Production uses OIDC/SAML (deferred).

## 6. Out of scope
Production connectors/PCI, Control Tower wiring, external Ombudsman handoff, real notification channels.
