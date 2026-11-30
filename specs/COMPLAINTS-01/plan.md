# Plan - COMPLAINTS-01 (technical plan)

## Architecture
```mermaid
flowchart LR
  UI[Next.js 15 + Carbon workbench] -->|same-origin BFF, httpOnly cookie, CSRF header| API[Fastify 5 API]
  API --> SVC[CaseService: persisting orchestrator + HITL actions]
  SVC --> PIPE[runPipeline: AGN1 > AGN2 > AGN3 > AGN4 + ENG1]
  PIPE -->|MCP client| GW[McpGateway: retry x3, timeout mapping, call log]
  GW --> T1[TOL1 secure-query-executor - read only]
  GW --> T2[TOL2 context-broker-hybrid-query - read only]
  GW --> T3[TOL3 notification-service - idempotent write]
  GW --> T4[TOL4 audit-logger - WORM hash chain]
  T1 --> PG[(PostgreSQL 15)]
  T2 --> PG
  T3 --> PG
  T4 --> PG
  SVC --> PG
```

## Decisions
| # | Decision | Why |
|---|---|---|
| D1 | Rules (STP gate, redress, approval matrix, SLA, clause check) are TypeScript, not prompts | constitution 3.2; testable, deterministic |
| D2 | LLM steps (ATS3/4/5/9/10/13) sit behind a provider interface; default `heuristic` | offline, reproducible evals; every output is schema-validated with a deterministic fallback |
| D3 | MCP SDK v2, servers connected in-process by the SDK's in-memory transport | same protocol path as HTTP, no sockets; the same servers can be mounted over Streamable HTTP |
| D4 | Money is integer pence everywhere | BR-03 boundary: 15000 passes, 15001 hard-stops |
| D5 | `audit_record` is append-only in the database (trigger) and hash-chained under an advisory lock | AC-7.1/7.2, BR-04 |
| D6 | Hybrid retrieval = idf-weighted coverage + graph linkage over a seeded corpus; tampered corpus excluded | no live Context Studio endpoint in the build environment (spec assumption 4) |
| D7 | Browser never calls the API directly; a Next.js BFF holds the service key and the session | secrets stay server-side |
| D8 | Dev persona login issues HS256 session JWTs; verification side is identity-provider agnostic | OIDC/SAML deferred (spec assumption 6) |

## Data model
See `data-model.md`. State machine: `intake > triaged > evidence_assembled > policy_determined > stp_gate > (dispatched | in_hitl_review) > closed`, plus `on_hold` and `escalated`.

## Failure behaviour
Tool timeout: retry (3 attempts) then `failed` and a `partial` evidence package with lowered confidence. Context Studio outage or grounding < 0.80: AGN3 escalates and asserts nothing.
Audit write failure: nothing is dispatched, case `on_hold`. Notification failure: case `on_hold` for retry; the idempotency key prevents a double send.
