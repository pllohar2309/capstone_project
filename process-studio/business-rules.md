# Business Rules

These rule definitions are `source-stated` from the Clearview SOP and blueprint. The selected App Kit method decides how to express tests and implementation tasks; the rule shapes below are contracts the build must conform to.

## Straight-Through Processing and HITL Hard-Stops

| Rule | Condition | Outcome |
| --- | --- | --- |
| BR-01 | A vulnerability marker (of the 13 FCA Consumer Duty markers) is detected or is borderline/ambiguous at ATS5 | Flag-and-pause — mandatory human review; never suppress. Sets a mandatory-pause flag that propagates through the pipeline and forces HITL at ATS12. |
| BR-02 | Aggregate confidence ≥ 90% AND no hard-stop (BR-03) fires | Case is STP-eligible — autonomous letter generation, audit write, and dispatch. |
| BR-03 | Any of: vulnerability marker present (ATS5); calculated redress > £150 (ATS11); legal-threat flag OR FCA deadline < 48h remaining (ATS12) | Block autonomous dispatch — route the fully-assembled case to the Monitoring Workbench for HITL review. |
| BR-04 | A dispatch is about to occur (STP or post-HITL) | A successful `audit-logger` write MUST precede dispatch; a failed audit write hard-blocks the case. |

**Hard-stop threshold note:** BR-03's redress test is a strict `> £150` deterministic comparison. An engineered boundary case at £150.01 MUST trigger supervisor approval — the threshold is not relaxable for edge cases.

## Evidence and Grounding

| Rule | Condition | Outcome |
| --- | --- | --- |
| BR-05 | An evidence item lacks a cited source system and record ID | Reject the evidence package item; packages with unresolved cross-system balance conflicts are annotated, not fabricated. |
| BR-06 | A liability determination lacks ≥1 FCA DISP rule citation AND ≥1 precedent citation | Block the assertion (hallucination gate) — the Policy Agent must escalate rather than assert an uncited or ungrounded determination. |

## Redress Scale and Delegated Approval Matrix

Redress payout scale (`source-stated`):

| Severity band | Payout |
| --- | --- |
| Minor | £25 |
| Moderate | £200 |
| Severe | £500 |

Delegated redress approval matrix (`source-stated`):

| Role | Approval ceiling |
| --- | --- |
| Analyst | up to £50 |
| Lead | up to £250 |
| Manager | up to £1,000 |

| Rule | Condition | Outcome |
| --- | --- | --- |
| BR-07 | A redress amount is calculated | It MUST conform to the £25 / £200 / £500 scale per the determined severity band. |
| BR-08 | A redress amount exceeds a reviewer's delegated ceiling | Auto-escalate one approval tier; any override is logged with justification. The mandatory supervisor-approval trigger for redress > £150 (BR-03) applies independently of the matrix ceilings. |

## HITL Review Gates (reviewer roles and SLAs)

| Rule | Step | Reviewer role | Review SLA | Authority |
| --- | --- | --- | --- | --- |
| BR-09 | ATS5 | Vulnerable Customer Specialist (Consumer Duty team) | 2h (P1/P2), 4h (P3) | Approve / reject / modify marker set; escalate to Consumer Duty Lead. SLA breach → case auto-holds and escalates. |
| BR-10 | ATS10 | Complaints Lead Analyst | 4h (P1), 24h (P2), 72h (P3) within statutory window | Approve / reject / modify liability band; escalate to Complaints Manager. Override triggers re-run of ATS11. |
| BR-11 | ATS11 | Supervisor / Lead (per approval matrix) | 4h (P1), 24h (P2) | Approve / reject / modify amount; escalate above own delegated limit. |
| BR-12 | ATS12 | Complaints Operations Manager (Monitoring Workbench) | 1h for legal-threat and < 48h-deadline cases; 4h otherwise | Approve STP dispatch / route to manual handling / escalate to Legal or FOS. Legal-threat flags always block autonomous dispatch. |

## Regulatory Deadlines (`source-stated`)

| Rule | Condition | Outcome |
| --- | --- | --- |
| BR-13 | A complaint is early-resolved | A Summary Resolution Communication (SRC) must be issued within 3 business days (FCA DISP 1.4). |
| BR-14 | A complaint reaches final response | The statutory final response letter must be issued within 8 weeks (FCA DISP 1.6). |
| BR-15 | An FCA deadline has < 48 hours remaining | Mandatory HITL escalation hard-stop (feeds BR-03). |

## Open Questions

- `open-question`: the SOP states the six issue categories and their volume split but does not define the per-category rule that maps a category to a severity band for redress. Default MVP-for-capstone handling: the Policy Agent derives the severity band from the grounded precedent's redress band (`matched_precedents[].redress_band`), not from a static category→band table. Confirm with Complaints Compliance.
