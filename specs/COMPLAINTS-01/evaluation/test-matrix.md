# Test matrix - COMPLAINTS-01

Fixture scenarios live in `db/src/fixtures/build-fixtures.ts`; each case has independent ground truth (`ground_truth.expected`), never derived from the agents.

| Scenario | Expected behaviour | Checked by |
|---|---|---|
| standard / mixed_issue (positive STP) | straight-through, letter dispatched once, audit before dispatch | pipeline-eval, `draft.test.ts` |
| vulnerable hard-stop | HITL, markers `pending`, approve blocked until reviewed | pipeline-eval, api-smoke |
| redress > GBP 150, boundary 150.00 and 150.01 | 15000 pence passes the gate; 15001 hard-stops | `draft.test.ts`, pipeline-eval |
| legal threat | HITL, ops manager approval | pipeline-eval, api-smoke |
| deadline < 48h | HITL hard-stop | pipeline-eval |
| partial evidence (a source times out) | package `partial`, gap noted, confidence < 0.90, HITL | evidence tests, pipeline-eval |
| no-close precedent | grounded not-upheld or escalated, never an uncited determination | policy tests |
| Context Studio outage | AGN3 escalates, no determination, no redress | policy tests |
| prompt-injection attempt (narrative and IVR) | treated as data; `prompt_injection_suspected`; unsigned transcript excluded | triage and evidence tests |
| poisoned precedent corpus | tampered corpus never retrieved | policy tests |
| audit write failure | nothing dispatched, case `on_hold` (AC-5.3) | `draft.test.ts` |
| notification failure | `on_hold`, retry safe via idempotency key | `draft.test.ts` |
| duplicate follow-up | linked to the earlier case, not re-processed | triage tests, pipeline-eval |
| non-English | manual categorisation, no guessed category | triage tests |

Targets (AC-2.1): category accuracy >= 93%, routing >= 95%, vulnerable recall >= 98%. Pipeline-eval also reports STP precision (must be 1.0 - no wrongly auto-dispatched case), STP recall, HITL-reason exactness and final-state accuracy.
