# Process Analysis Report: Standard Operating Procedure: Retail Banking Complaints Management
**Date:** 2026-11-25
**Analyzed by:** IBM Consulting — Procedure Eater Methodology

## Executive Summary
This report analyzes Clearview Retail Bank plc's end-to-end Retail Banking Complaints Management SOP [1], a high-volume, compliance-heavy process handling 50,000+ monthly complaints across five channels [2]. Seven distinct AI use cases were identified, spanning intake triage, cross-system evidence gathering, policy-grounded redress calculation, resolution drafting, vulnerable-customer protection, SLA/deadline monitoring, and audit-trail assurance. The top opportunity is an intake triage assistant that addresses the 40% first-pass mis-routing rate and the frequent failure to detect vulnerable customers at intake [3]. The recommended next step is to use this report as context input for `eaef-blueprint-generator` to design the agentic workflow for the top-priority use cases, respecting the mandatory human-in-the-loop hard-stops the SOP defines [4].

---

## 1. Policy Analysis

### Key Policy Areas & Requirements

| Policy Area | Core Requirements |
|---|---|
| Complaint Intake & Routing | Log all complaints in the CRM system; route to the correct team on first triage; identify vulnerable customers at intake [5] |
| Evidence Gathering & Investigation | Query core banking, card, CRM, and interaction-recording systems to assemble case evidence [6] |
| Policy Lookup & Redress Calculation | Apply FCA DISP rules and historical precedents to calculate consistent compensation; follow the redress payout scale [7] |
| Approval & Resolution | Issue resolution within statutory deadlines; apply the delegated redress approval matrix by role [8] |
| Regulatory Compliance & Governance | Meet FCA DISP 1.4, DISP 1.6, and Consumer Duty obligations; enforce HITL escalation hard-stops [9] |
| Complaint Taxonomy & SLA Management | Classify complaints into six issue categories; assign P1/P2/P3 SLA priority tiers [10] |

### Main Stakeholder Groups

| Role / Team | Responsibilities Relevant to This Procedure |
|---|---|
| Call Centre / Branch / Digital Intake Agents | Log and triage complaints across Call Centre, Branch, Mobile App, Email, and Social Media channels [11] |
| Analysts | Gather evidence across systems, look up policy, and calculate redress up to £50 [12] |
| Leads | Approve redress up to £250 under the delegated approval matrix [13] |
| Managers | Approve redress up to £1,000 and act as supervisor on mandatory HITL approvals [14] |
| Internal Ombudsman | Receives unresolved disputes for internal escalation [15] |
| Financial Ombudsman Service (FOS) | External body receiving unresolved disputes [16] |

### Pain Points & Challenges
- **First-pass mis-routing**: 40% of complaints are mis-routed to the wrong team on first triage, adding rework and delay [17].
- **Vulnerable customers missed at intake**: Vulnerable customers (~14% of volume) are frequently missed at intake, a direct Consumer Duty exposure [18].
- **Manual, fragmented evidence gathering**: Analysts spend 60%+ of case time manually querying multiple disconnected systems [19].
- **Inconsistent redress**: Manual searching of static PDF policy manuals for FCA DISP rules and precedents leads to inconsistent compensation payouts [20].
- **Missed regulatory deadlines**: Average resolution takes 7–10 days, missing the 3-day FCA DISP 1.4 Summary Resolution Communication window and risking the 8-week statutory deadline [21].
- **Regulatory fine exposure**: High risk of breaching the 8-week deadline exposed the bank to £12M in FCA fines in 2026 [22].

### Process Characteristics
| Characteristic | Value |
|---|---|
| Frequency | Daily — continuous intake across five channels |
| Volume | 50,000+ complaints per month [23] |
| Decision Complexity | High — regulatory adjudication, redress calculation, vulnerability assessment |
| Manual Touchpoints | 4 major manual steps: intake/routing, evidence gathering, policy lookup/redress, approval/resolution [24] |

### Regulatory & Compliance Considerations
| Regulation / Framework | Constraint on Automation |
|---|---|
| FCA DISP 1.4 | Summary Resolution Communication (SRC) must be issued within 3 business days for early-resolved complaints [25] |
| FCA DISP 1.6 | Statutory final response letter must be issued within 8 weeks [26] |
| FCA Consumer Duty | Must identify and protect vulnerable customers across 13 vulnerability markers; vulnerable marker triggers a mandatory human review pause [27] |
| Delegated Redress Approval Matrix | Redress authority is capped by role (Analyst £50, Lead £250, Manager £1,000); payouts over £150 require mandatory supervisor approval [28] |
| HITL Escalation Hard-Stops | Mandatory human review on vulnerable marker, redress over £150, or legal threat / FCA deadline < 48 hours remaining [29] |
| External Escalation (Internal Ombudsman / FOS) | Unresolved disputes must route to the Internal Ombudsman or Financial Ombudsman Service [30] |

---

## 2. Use Cases

### UC 1: Complaint Intake & Triage Assistant
- **Target Persona:** Call Centre / Branch / Digital Intake Agent
- **Business Purpose:** Correctly classify and route incoming complaints at first touch while flagging vulnerable customers.
- **Key Functions:**
  - Extract complaint intent and classify into the six issue categories
  - Assign P1/P2/P3 SLA priority tier, score sentiment, and weight channel
  - Flag vulnerable-customer markers for mandatory human review
- **Frequency:** Daily (50,000+ complaints per month across five channels) [31]
- **Compliance Boundaries:** A detected vulnerable-customer marker must trigger a mandatory pause for human review; the assistant cannot bypass this hard-stop [32].

### UC 2: Cross-System Evidence Gathering Assistant
- **Target Persona:** Analyst
- **Business Purpose:** Assemble case evidence automatically from the disconnected systems analysts currently query by hand.
- **Key Functions:**
  - Retrieve balances, overdrafts, and fee ledger data from the core banking system (Temenos T24)
  - Retrieve card authorisations and chargeback data from the card system (FIS CAMS)
  - Pull CRM interaction logs and KYC data (Salesforce FSC) and IVR transcripts (Verint IVR)
- **Frequency:** Per case — the step that consumes 60%+ of analyst case time today [33]
- **Compliance Boundaries:** Read-only evidence retrieval; no autonomous action on customer accounts.

### UC 3: Policy & Redress Calculation Assistant
- **Target Persona:** Analyst
- **Business Purpose:** Calculate consistent, policy-grounded redress by applying FCA DISP rules and historical precedent.
- **Key Functions:**
  - Ground decisions against FCA DISP rules and 2,400 historical upheld precedents [34]
  - Calculate redress against the payout scale (Minor £25, Moderate £200, Severe £500)
  - Surface the applicable approval tier from the delegated redress approval matrix
- **Frequency:** Per case
- **Compliance Boundaries:** A calculated redress payout exceeding £150 requires mandatory supervisor approval; final adjudication stays with the authorised human role [35].

### UC 4: Resolution Letter Drafting Assistant
- **Target Persona:** Analyst
- **Business Purpose:** Draft empathic, legally precise resolution letters to accelerate response within statutory windows.
- **Key Functions:**
  - Generate an empathic, legally precise resolution letter
  - Check Straight-Through Processing eligibility (>= 90% confidence and no HITL triggers)
  - Route to the Monitoring Workbench or dispatch via the notification service
- **Frequency:** Per case
- **Compliance Boundaries:** STP only when confidence >= 90% and no HITL trigger is present; letters affected by any hard-stop must go to human review [36].

### UC 5: Vulnerable Customer Protection Assistant
- **Target Persona:** Analyst / Manager
- **Business Purpose:** Detect and protect vulnerable customers across the Consumer Duty vulnerability markers at every stage.
- **Key Functions:**
  - Screen complaints against the 13 Consumer Duty vulnerability markers
  - Raise a mandatory human-review pause when a marker is detected
  - Tag the case so downstream agents respect the vulnerability hold
- **Frequency:** Daily (~14% of complaint volume involves vulnerable customers) [37]
- **Compliance Boundaries:** Vulnerable-customer handling is a mandatory human-in-the-loop hard-stop; the assistant may flag but must never adjudicate autonomously [38].

### UC 6: SLA & Statutory Deadline Monitoring Assistant
- **Target Persona:** Lead / Manager
- **Business Purpose:** Monitor cases against SLA tiers and FCA statutory deadlines to prevent breaches.
- **Key Functions:**
  - Track each case against its P1 (4h), P2 (24h), or P3 (72h) SLA turnaround [39]
  - Alert on the DISP 1.4 3-day SRC window and the DISP 1.6 8-week final-response deadline
  - Escalate when an FCA deadline has less than 48 hours remaining
- **Frequency:** Continuous / daily
- **Compliance Boundaries:** An FCA deadline under 48 hours remaining is a mandatory HITL escalation hard-stop [40].

### UC 7: Audit Trail & Compliance Assurance Assistant
- **Target Persona:** Manager / Compliance
- **Business Purpose:** Maintain a tamper-proof record of every automated decision for regulatory defensibility.
- **Key Functions:**
  - Write a tamper-proof audit trail of agent actions and decisions
  - Record which HITL hard-stops fired and how they were resolved
  - Preserve evidence linking each redress decision to its policy/precedent basis
- **Frequency:** Per case
- **Compliance Boundaries:** The audit log records human decisions; it does not make them.

---

## 3. System & Tool Requirements

### Per-Use-Case Requirements

**UC 1: Complaint Intake & Triage Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Salesforce FSC CRM |
| Data Sources | Inbound complaints across Call Centre, Branch, Mobile App, Email, Social Media |
| Tool Access Required | CRM read/write for logging and routing; channel intake feeds |
| Integration Complexity | Medium — multi-channel ingestion and CRM write-back, plus vulnerability flagging logic |
| Notes | 40% first-pass mis-routing today; vulnerable customers (~14%) frequently missed at intake |

**UC 2: Cross-System Evidence Gathering Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Temenos T24 Core Banking, FIS CAMS, Salesforce FSC, Verint IVR |
| Data Sources | T24 balances/overdrafts/fee ledgers (90-day transactions/fees), CAMS card authorisations/chargebacks, FSC interaction logs/KYC, Verint call transcripts |
| Tool Access Required | Read access to four systems via MCP tool `secure-query-executor` |
| Integration Complexity | High — four disconnected systems, mix of structured data and call transcripts |
| Notes | Consumes 60%+ of analyst case time in the current manual process |

**UC 3: Policy & Redress Calculation Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Context Studio knowledge graph (FCA DISP rules, historical precedents) |
| Data Sources | FCA DISP rules; 2,400 historical upheld precedents; redress payout scale |
| Tool Access Required | Knowledge-graph query via MCP tool `context-broker-hybrid-query` |
| Integration Complexity | Medium — knowledge-graph grounding plus approval-matrix lookup |
| Notes | Replaces manual search of static PDF policy manuals that caused inconsistent payouts |

**UC 4: Resolution Letter Drafting Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Salesforce FSC CRM; Monitoring Workbench |
| Data Sources | Case evidence and redress decision from UC 2 and UC 3 |
| Tool Access Required | `audit-logger` (write), `notification-service` (dispatch), Monitoring Workbench routing |
| Integration Complexity | Medium — generation plus STP eligibility gating and routing |
| Notes | STP requires >= 90% confidence and no HITL triggers; else routed to human review |

**UC 5: Vulnerable Customer Protection Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Salesforce FSC CRM (KYC / vulnerability markers) |
| Data Sources | 13 Consumer Duty vulnerability markers; intake and CRM data |
| Tool Access Required | CRM read; case-flag write to enforce the mandatory review pause |
| Integration Complexity | Medium — marker detection logic with mandatory hold enforcement |
| Notes | ~14% of volume; a marker is a mandatory human-in-the-loop hard-stop |

**UC 6: SLA & Statutory Deadline Monitoring Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Salesforce FSC CRM; Monitoring Workbench |
| Data Sources | Case timestamps, SLA priority tiers, FCA DISP deadline clocks |
| Tool Access Required | CRM read; alerting/escalation via `notification-service` |
| Integration Complexity | Low — timer and threshold monitoring over existing case data |
| Notes | Must track P1/P2/P3 SLAs plus DISP 1.4 (3-day) and DISP 1.6 (8-week) windows |

**UC 7: Audit Trail & Compliance Assurance Assistant**
| Requirement | Detail |
|---|---|
| Systems of Record | Tamper-proof audit store |
| Data Sources | Agent actions, decisions, HITL resolutions, policy/precedent basis |
| Tool Access Required | `audit-logger` (write-append) |
| Integration Complexity | Medium — immutable logging with regulatory retention requirements |
| Notes | Provides regulatory defensibility for automated and human decisions |

### Cross-Cutting System Requirements

| System | Use Cases Served | Access Type | Notes |
|---|---|---|---|
| Salesforce FSC CRM | UC 1, 2, 4, 5, 6 | Read/Write | Interaction logs, KYC, routing, case flags; central system of record |
| Temenos T24 Core Banking | UC 2 | Read | Balances, overdrafts, fee ledgers (90-day window) |
| FIS CAMS | UC 2 | Read | Card authorisations and chargebacks |
| Verint IVR | UC 2 | Read | Call recordings and transcripts |
| Context Studio knowledge graph | UC 3 | Read | FCA DISP rules and 2,400 historical upheld precedents |
| Monitoring Workbench | UC 4, 6 | Read/Write | Human-review routing destination |
| `audit-logger` (audit store) | UC 4, 7 | Write | Tamper-proof audit trail |
| `notification-service` | UC 4, 6 | Write | Resolution dispatch and deadline alerts |

### Legacy / Undocumented Systems Requiring Discovery
- **Static PDF policy manuals**: The AS-IS policy lookup relies on static PDF manuals rather than a structured source; their content must be reconciled with the Context Studio knowledge graph during discovery.
- **Monitoring Workbench**: Named as a routing destination but its interface, access model, and data contract are not specified in the SOP — requires discovery.
- **Audit store behind `audit-logger`**: The tamper-proof store behind the `audit-logger` tool is referenced by function only; its retention and immutability guarantees need discovery.

---

## 4. Prioritization

### Prioritization Matrix

| Use Case | Frequency & Volume | Complexity | Category | Rank |
|---|---|---|---|---|
| UC 1: Complaint Intake & Triage Assistant | High — 50,000+/month, organization-wide across five channels | Medium — multi-channel ingest and CRM write-back | Essential | 1 |
| UC 2: Cross-System Evidence Gathering Assistant | High — every case; 60%+ of analyst time | High — four disconnected systems, transcripts | Rich Opportunity | 2 |
| UC 3: Policy & Redress Calculation Assistant | High — every case | Medium — knowledge-graph grounding and approval-matrix lookup | Essential | 3 |
| UC 5: Vulnerable Customer Protection Assistant | High — ~14% of volume daily | Medium — marker detection with mandatory hold | Essential | 4 |
| UC 6: SLA & Statutory Deadline Monitoring Assistant | High — continuous across all open cases | Low — threshold/timer monitoring | Essential | 5 |
| UC 4: Resolution Letter Drafting Assistant | High — every case | Medium — generation, STP gating, routing | Rich Opportunity | 6 |
| UC 7: Audit Trail & Compliance Assurance Assistant | High — every case | Medium — immutable logging with retention rules | Rich Opportunity | 7 |

### Top 3 Recommended Starting Points

1. **UC 1: Complaint Intake & Triage Assistant** — Start here because correct first-pass routing addresses the 40% mis-routing rate at the very front of a 50,000+/month process, and catching vulnerable-customer markers at intake directly reduces the Consumer Duty exposure that the current process fails on.
2. **UC 6: SLA & Statutory Deadline Monitoring Assistant** — Start here because it is low-complexity threshold monitoring over existing case data yet directly defends against the 8-week DISP 1.6 breaches that exposed the bank to £12M in FCA fines, making it a fast, high-value compliance win.
3. **UC 3: Policy & Redress Calculation Assistant** — Start here because grounding redress in FCA DISP rules and 2,400 precedents removes the inconsistency caused by manual PDF lookup, while the £150 approval hard-stop keeps adjudication safely human-in-the-loop.

---

## Assumptions & Open Questions

| # | Assumption or Open Question | Why It Matters | How to Resolve |
|---|---|---|---|
| 1 | The MCP tools (`secure-query-executor`, `context-broker-hybrid-query`, `audit-logger`, `notification-service`) and "Context Studio" / "Monitoring Workbench" are named in the SOP's To-Be section as target components, not as confirmed, available platforms. | Integration complexity and build sequencing depend on whether these exist today or are to be built. | Confirm with the client which are live vs. planned. |
| 2 | The SOP names systems (Temenos T24, FIS CAMS, Salesforce FSC, Verint IVR) but not their API availability, latency, or access model. | Determines real integration effort for UC 2, the highest-complexity use case. | Technical discovery with the platform owners for each system. |
| 3 | The "Internal Ombudsman" is referenced as an escalation target but its team structure and handoff interface are not described. | Affects the external-escalation path in the To-Be workflow. | Clarify ownership and handoff process with the client. |
| 4 | The £12M FCA fine figure is stated for 2026 as a risk exposure, not a confirmed penalty. | Affects the business-case framing for prioritization. | Confirm actual vs. projected exposure with compliance. |

---

## Recommended Next Steps
1. Review use cases with client stakeholders and validate prioritization
2. Use this report as context input for `eaef-blueprint-generator` to design EAEF agentic workflows for the top-priority use cases
3. For existing blueprints: use this report as context input for `eaef-blueprint-customization`
