# Data model - COMPLAINTS-01

Authoritative definition: `db/prisma/schema.prisma` (+ migrations `0001_init`, `0002_audit_worm`). Domain constants: `db/src/domain.ts`.

| Table | Purpose |
|---|---|
| `customer`, `case` | customer and complaint; the case carries the pipeline outputs as JSON (triage, evidence, liability, redress, STP decision, letter) and integer-pence `redress_pence` |
| `ground_truth`, `mock_fault` | independent expected outcomes for evaluation; injected faults (timeout, audit failure, notification failure, Context Studio outage) |
| `t24_transaction`, `cams_authorisation`, `fsc_interaction`, `ivr_call` | mocked systems of record read through TOL1 |
| `disp_rule`, `precedent`, `precedent_rule` | Context Studio corpus (15 DISP rules, 2,640 governed precedents, 3 tampered kept in a separate corpus) |
| `step_run` | one row per executed step per run: agent, zone, latency, confidence, hard-stops, MCP calls |
| `mcp_call_log` | every tool attempt with status and latency |
| `hitl_ticket`, `review_action` | human review tickets (roles, due time, tier) and every reviewer action with justification |
| `dispatch` | idempotent notification record (unique idempotency key) |
| `audit_record` | WORM, hash-chained: `immutable_hash = SHA-256(previous_hash || canonical_json(record))`; UPDATE/DELETE/TRUNCATE rejected by trigger |

## Consumer Duty markers (assumption 1)
Four FCA FG21/1 driver groups, 13 markers: **health** (physical disability or illness, mental health condition, cognitive impairment, hearing or visual impairment),
**life event** (bereavement, relationship breakdown, job loss or income shock, caring responsibilities), **resilience** (low emotional resilience, financial difficulty or over-indebtedness),
**capability** (low literacy or numeracy, limited English proficiency, low digital skills).

## Case states
`intake`, `triaged`, `evidence_assembled`, `policy_determined`, `stp_gate`, `dispatched`, `in_hitl_review`, `on_hold`, `escalated`, `closed`.
