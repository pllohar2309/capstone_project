# Integration Decisions

## External Systems

| System | Mode | Notes |
| --- | --- | --- |
| Temenos T24 Core Banking | mock | `user-decided`: realistic fixtures supply 90-day transaction, fee, and overdraft ledger records keyed to customer/account. Accessed in-workflow via `secure-query-executor`; real OAuth 2.0 + mTLS auth is `deferred` to deployment. |
| FIS CAMS | mock | `user-decided`: fixtures supply card authorisation, chargeback, and dispute records. Accessed via `secure-query-executor`; real OAuth 2.0 + API key + mTLS and PCI-DSS controls are `deferred`. |
| Salesforce FSC CRM | mock | `user-decided`: fixtures supply the canonical case record, interaction history, KYC, and standing vulnerability flags. The real system is bidirectional (read/write); for the capstone, case creation and status updates are written to the PostgreSQL store rather than back to a live FSC. |
| Verint IVR | mock | `user-decided`: fixtures supply call transcript segments. Real token-based retrieval and speech-to-text latency are `deferred`. |
| Context Studio | real (via MCP) | `user-decided`: integrated through `context-broker-hybrid-query` for hybrid vector + graph retrieval over FCA DISP rules and upheld precedents. `open-question` default: if no live corpus exists in the build environment, back the tool with a seeded DISP rule + precedent fixture so the grounding contract is testable. |
| Monitoring Workbench | build | `user-decided`: built as the Next.js 15 + Carbon web app. Receives HITL-flagged cases, surfaces audit traces, and hosts the Human Validation Panel. UI data contracts are in `data-contracts.md`. |

## MCP Tools (summary — full I/O in `mcp-tool-register.md`)

| Tool | Mode | Backend strategy |
| --- | --- | --- |
| secure-query-executor (TOL1) | build | MCP server fronting the four mocked legacy systems; enforces read-only scope, parameterised queries, PII masking, and the 90-day window against fixture data. |
| context-broker-hybrid-query (TOL2) | build | MCP server providing hybrid retrieval against Context Studio (or the seeded DISP/precedent fixture per the open-question default); enforces the citation-return contract. |
| notification-service (TOL3) | build | MCP server dispatching resolution letters and HITL alerts; idempotency keys prevent duplicate dispatch. For the capstone, dispatch records a confirmation against the case rather than sending to a live customer channel. |
| audit-logger (TOL4) | build | New-build MCP server writing append-only, hash-chained audit records to the PostgreSQL store; append-only immutability enforced. |

## Fixture and Source Expectations

- Mock systems require fixture records covering: positive STP cases, a vulnerable-marker case (ATS5 hard-stop), a redress > £150 case (ATS11 hard-stop), a legal-threat / FCA-deadline < 48h case (ATS12 hard-stop), a partial-evidence case (one source-system query fails), and a no-close-precedent case (low grounding confidence). Fixture shapes are in `data-contracts.md`.
- `context-broker-hybrid-query` must return at least one applicable DISP rule and at least one matched precedent with citations for grounded cases, so the Policy Agent's no-uncited-assertion contract can be validated.

## Environment and Credential Assumptions

- `inferred`: authentication to the four mocked legacy systems is stubbed at the fixture boundary; secrets management for real connectors is `deferred` to deployment. [inferred]
- `inferred`: the PostgreSQL 15 instance (via Prisma ORM) backs the canonical case record, the audit trail, and the seeded 300 synthetic complaints; Docker Compose brings up the backend orchestrator, the four MCP tool endpoints, the database, and the frontend together.
