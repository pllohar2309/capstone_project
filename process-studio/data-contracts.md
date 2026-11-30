# Data Contracts

Field names are canonical across the payload — the handshake payloads, fixtures, and UI screens below reuse the same names the agent and tool registers use.

## Core Entities

### CanonicalCaseRecord (DPS1)
| Field | Type | Meaning |
| --- | --- | --- |
| case_id | str | Stable case identifier. |
| customer_id | str | Customer identifier. |
| channel | enum(call_centre, branch, mobile_app, email, social_media) | Intake channel. |
| raw_complaint_text | str | Verbatim complaint body / transcript. |
| issue_category | enum (6 taxonomy classes) | Assigned category. |
| sla_tier | enum(P1, P2, P3) | Priority tier. |
| sentiment_score | int (0–100) | Channel-weighted sentiment. |
| vulnerability_flags | [VulnerabilityMarker] | Detected markers (may be empty). |
| routing_decision | str | Owning-team route. |
| case_state | enum (see state model) | Current workflow state. |

### VulnerabilityMarker
| Field | Type | Meaning |
| --- | --- | --- |
| marker_id | enum (1 of 13 FCA Consumer Duty markers) | Marker identity. |
| category | enum(health, life_event, resilience, capability) | Marker grouping. |
| detection_confidence | float | Recall-biased confidence. |
| reviewer_status | enum(pending, confirmed, rejected, modified) | HITL outcome. |

### EvidencePackage
| Field | Type | Meaning |
| --- | --- | --- |
| case_id | str | Owning case. |
| items | [EvidenceItem] | Reconciled, timeline-ordered items. |
| completeness_flag | enum(complete, partial) | Whether any source query failed. |
| conflicts | [str] | Annotated unresolved cross-system conflicts. |

### EvidenceItem
| Field | Type | Meaning |
| --- | --- | --- |
| source_system | enum(T24, CAMS, FSC, IVR) | Provenance (required — BR-05). |
| record_id | str | Source record identifier (required — BR-05). |
| event_timestamp | datetime | For chronological ordering. |
| payload | dict | The record data. |

### LiabilityDetermination
| Field | Type | Meaning |
| --- | --- | --- |
| case_id | str | Owning case. |
| outcome | enum(upheld, not_upheld) | Liability outcome. |
| disp_citations | [str] | ≥1 cited FCA DISP rule (required — BR-06). |
| precedent_citations | [str] | ≥1 cited precedent (required — BR-06). |
| grounding_confidence | float | Grounding confidence. |

### ResolutionLetter
| Field | Type | Meaning |
| --- | --- | --- |
| case_id | str | Owning case. |
| template_id | str | SRC (DISP 1.4) or final response (DISP 1.6). |
| body | str | Generated letter text. |
| mandatory_clauses_present | bool | FOS referral + regulatory wording check. |

### AuditRecord (DPS6)
| Field | Type | Meaning |
| --- | --- | --- |
| trace_id | str | Audit record identifier. |
| case_id | str | Owning case. |
| step_id | enum(ATS1..ATS14) | Emitting step. |
| agent_id | enum(AGN1, AGN2, AGN3, AGN4, ENG1) | Acting agent. |
| decision_output | dict | Decision + reasoning/citations. |
| confidence_score | float | Self + eval confidence. |
| hitl_action | Optional[str] | HITL trigger + resolution. |
| immutable_hash | str | Hash-chain value. |

## Agent Handshake JSON Payloads

### TriageHandshake (AGN1 → AGN2)
```json
{
  "case_id": "CMP-000123",
  "customer_id": "CUST-88213",
  "issue_category": "duplicate_charges_wrong_fees",
  "sla_tier": "P2",
  "sentiment_score": 22,
  "vulnerability_flags": [],
  "account_ids": ["T24-ACC-55120", "CAMS-CARD-99812"],
  "mandatory_pause": false
}
```

### EvidenceHandshake (AGN2 → AGN3)
```json
{
  "case_id": "CMP-000123",
  "issue_category": "duplicate_charges_wrong_fees",
  "evidence_package_ref": "EVP-000123",
  "completeness_flag": "complete",
  "conflicts": []
}
```

### PolicyHandshake (AGN3 → AGN4)
```json
{
  "case_id": "CMP-000123",
  "liability_outcome": "upheld",
  "disp_citations": ["DISP 1.4.4"],
  "precedent_citations": ["PREC-01842"],
  "redress_amount": 60.00,
  "approval_tier": "lead",
  "grounding_confidence": 0.95,
  "aggregate_confidence": 0.94,
  "hard_stop_flags": {
    "vulnerable_marker": false,
    "redress_over_150": false,
    "legal_or_deadline": false
  }
}
```

## Fixture Shapes (seeded 300 synthetic complaints, PostgreSQL via Prisma)

The seed set is `user-decided` at 300 synthetic complaints. Variety requirements (`inferred` distribution):

- Spread across the six issue categories roughly per SOP volume split (duplicate charges 28%, ATM/payment failures 22%, unauthorised transactions 18%, mortgage/loan 15%, account closure/switching 10%, data/privacy 7%) and the five channels.
- At least ~14% carry a vulnerability marker (SOP's vulnerable-customer volume) to exercise ATS5.
- Mandatory edge cases, each ≥1 record: positive STP case (confidence ≥ 90%, no hard-stop); vulnerable-marker case (BR-03 hard-stop); redress > £150 case including a £150.01 boundary case; legal-threat / FCA-deadline < 48h case; partial-evidence case (one source-system query fails → `completeness_flag=partial`); no-close-precedent case (low grounding confidence → AGN3 escalates).

Mock source-system fixture entities (keyed to `customer_id` / `account_id`):

- **T24 fixture:** `{account_id, txn_id, posting_date, amount, fee_code, balance}` — 90-day ledger.
- **CAMS fixture:** `{card_id, auth_id, merchant, amount, chargeback_status}`.
- **FSC fixture:** `{customer_id, interaction_id, channel, timestamp, kyc_vulnerability_flags[]}`.
- **IVR fixture:** `{call_id, customer_id, transcript_segment, distress_markers[]}`.
- **Context Studio / DISP fixture (per open-question default):** `{rule_id, rule_text}` DISP rules and `{precedent_id, issue_category, liability, redress_band}` upheld precedents, so `context-broker-hybrid-query` returns non-empty citations for grounded cases.

## State Model — Case Lifecycle

**States:** `intake` → `triaged` → `evidence_assembled` → `policy_determined` → `stp_gate` → (`dispatched` | `in_hitl_review`) → `closed`; plus `on_hold` and `escalated`.

**Transitions:**
- `intake → triaged`: AGN1 completes ATS1–ATS7.
- `triaged → evidence_assembled`: AGN2 completes ATS8–ATS9.
- `evidence_assembled → policy_determined`: AGN3 completes ATS10–ATS11 with cited grounding.
- `policy_determined → stp_gate`: AGN4 evaluates ATS12.
- `stp_gate → dispatched`: BR-02 satisfied (confidence ≥ 90%, no hard-stop) — after mandatory audit write.
- `stp_gate → in_hitl_review`: any hard-stop fires or confidence < 90% (BR-03).
- `in_hitl_review → dispatched`: reviewer approves (post audit write).
- `in_hitl_review → on_hold`: review SLA breached (BR-09–BR-12) — auto-hold and escalate.
- any → `escalated`: "Escalate to Investigations" / Legal / FOS.
- `dispatched → closed`: audit write confirmed.

**Terminal states:** `closed`, `escalated`.

**Invariant:** no transition into `dispatched` or `closed` may occur without a successful `AuditRecord` write (BR-04).

## Monitoring Workbench — Per-Screen Data Contracts

- **KPI Dashboard (live cards):**
  - Data consumed: `stp_rate` (derived), open case counts by `sla_tier`, HITL queue depth (count of `in_hitl_review`), `deadline_at_risk` count (cases with FCA deadline < 48h). Sources: case store + AGN4 STP decisions.
  - Actions: drill-through to the filtered complaint table.
- **Complaint Table (filterable):**
  - Data consumed: `case_id`, `customer_id`, `issue_category`, `sla_tier`, `case_state`, `vulnerability_flags` (badge), `redress_amount`. Source: CanonicalCaseRecord + PolicyHandshake.
  - Actions: filter by category / tier / state / vulnerability; open a case.
- **Agent Execution Monitor:**
  - Data consumed: per-case step trace ATS1–ATS14 with `agent_id`, step status, `confidence_score`, and `hard_stop_flags`. Source: AuditRecord stream.
  - Actions: expand a step; view the context payload reference.
- **Audit Trail Viewer:**
  - Data consumed: `AuditRecord` list for the case (`trace_id`, `step_id`, `agent_id`, `decision_output`, `immutable_hash`, `hitl_action`). Source: audit-logger (TOL4).
  - Actions: read-only; verify hash chain.
- **Inline Resolution Letter Editor:**
  - Data consumed: `ResolutionLetter` (`template_id`, `body`, `mandatory_clauses_present`). Source: AGN4 (ATS13).
  - Actions: edit letter body; re-run mandatory-clause check.
- **Human Validation Panel:**
  - Data consumed: `PolicyHandshake` (`liability_outcome`, `redress_amount`, `disp_citations`, `precedent_citations`, `aggregate_confidence`, `hard_stop_flags`), `vulnerability_flags`. Source: AGN3 + AGN4.
  - Actions: **Approve & Dispatch** (writes audit, then dispatches via notification-service); **Request Agent Re-triage** (returns case to AGN1); **Escalate to Investigations** (sets `escalated`, raises ticket). Alert banners render when `hard_stop_flags.vulnerable_marker` or `hard_stop_flags.redress_over_150` is true.
