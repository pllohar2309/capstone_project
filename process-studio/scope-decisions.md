# Scope Decisions

## Build Tier and Scope Pattern

| Decision | State | Value | Rationale |
| --- | --- | --- | --- |
| Build tier | user-decided | Full | All four agents, full end-to-end orchestration, all three HITL hard-stops, and the full Monitoring Workbench UI are in scope. |
| Scope pattern | user-decided | Full end-to-end 4-agent swarm | The capstone deliverable builds the entire AGN1 → AGN2 → AGN3 → AGN4 pipeline, not a slice. |
| Primary surface | user-decided | Full web app (Next.js 15 Monitoring Workbench) | Operators, reviewers, and compliance need live KPI cards, a filterable complaint table, an agent execution monitor, the audit trail viewer, an inline letter editor, and the Human Validation Panel. |
| Repository topology | user-decided | Single repo (`fde-capstone-complaints`) | One repository organised into `/context-studio/`, `/process-studio/`, `/specs/`, `/agents/`, `/frontend/`, `/backend/`, `/db/`. Chosen explicitly over frontend+backend split to keep the capstone a single cohesive deliverable. |
| Reliability targets | source-stated | Preserved as Full-tier build constraints | The blueprint ships the 142-case eval harness, so the 99.9% deterministic / >97% GREEN-AI / 100% Policy-citation targets are measurable and are kept as constraints (see `implementation-brief.md`). |

## Agents In Scope

All four agents plus the deterministic rule engine are `build`:

- **AGN1 Triage Agent** — ATS1–ATS7.
- **AGN2 Evidence Agent** — ATS8, ATS9.
- **AGN3 Policy Agent** — ATS10, ATS11.
- **AGN4 Draft Agent** — ATS12, ATS13, ATS14.
- **Deterministic Rule Engine** — ATS1, ATS2, ATS6, ATS7, ATS8, ATS11, ATS12, ATS14.

No agent is deferred or out of scope.

## UX Surface and Interaction Model

`user-decided`: Full web app — the Next.js 15 Monitoring Workbench styled with Carbon Design System. In-scope screens and their actions are specified as data contracts in `data-contracts.md`:

- Live KPI cards (STP rate, open cases by SLA tier, HITL queue depth, deadline-at-risk count).
- Filterable complaint table.
- Step-by-step agent execution monitor (ATS1–ATS14 trace per case).
- Tamper-proof audit trail viewer.
- Inline resolution letter editor.
- Human Validation Panel: **Approve & Dispatch**, **Request Agent Re-triage**, **Escalate to Investigations**, plus **Vulnerable Customer** and **> £150 redress** alert banners.

## Integration Modes (summary — see `integration-decisions.md`)

- Mock (`user-decided`): Temenos T24, FIS CAMS, Salesforce FSC, Verint IVR — realistic fixtures.
- Real via MCP (`user-decided`): Context Studio through `context-broker-hybrid-query`.
- Build (`user-decided`): Monitoring Workbench UI, and all four MCP tools (`secure-query-executor`, `context-broker-hybrid-query`, `notification-service`, `audit-logger`).

## Assumptions

- `inferred`: the seeded 300 synthetic complaints are distributed across the six issue categories and five channels, and include positive STP cases plus at least one case triggering each of the three hard-stops (see `data-contracts.md` fixture variety).
- `inferred`: because the four legacy systems are mocked, their OAuth 2.0 / mTLS authentication is stubbed at the fixture boundary; real auth is deferred to deployment. [inferred]
- `inferred`: the Context Studio precedent corpus is reachable through `context-broker-hybrid-query`; if a live corpus is unavailable in the build environment, a representative FCA DISP rule + precedent fixture backs the MCP tool so the grounding contract remains testable.

## [NEEDS CLARIFICATION] Markers

- `[NEEDS CLARIFICATION: Context Studio is integrated via context-broker-hybrid-query while the four legacy systems are mocked — if the build environment has no live Context Studio precedent corpus, back the MCP tool with a seeded DISP rule + precedent fixture, or point it at a provided endpoint?]`
  - *Default resolution:* seed a representative FCA DISP rule + upheld-precedent fixture behind `context-broker-hybrid-query` so the Policy Agent's 100% citation-coverage contract is exercised in the capstone; swap to the live endpoint at deployment. Recorded in `integration-decisions.md` and `data-contracts.md`.

## Deferred Scope

- `deferred`: production OAuth 2.0 / mTLS / PCI-DSS connectivity to the four real systems; replaced by fixtures for the capstone.
- `deferred`: Control Tower observability wiring; the build uses structured logging. The Monitoring Workbench panels remain in scope.
- `deferred`: the external escalation handoff to the Internal Ombudsman / Financial Ombudsman Service beyond raising the "Escalate to Investigations" action and ticket.
