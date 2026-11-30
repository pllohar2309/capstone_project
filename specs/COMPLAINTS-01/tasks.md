# Tasks - COMPLAINTS-01

Status: all tasks complete. Each task cites the acceptance criteria it satisfies and how it is verified.

| ID | Task | AC | Verified by |
|---|---|---|---|
| T01 | Constitution, spec, JSON Schemas, MCP tool contracts | - | schemas load and validate every agent payload at runtime |
| T02 | Prisma schema, migrations, WORM audit trigger, 300-case seed with ground truth | AC-7.1 | `db` seed counts; UPDATE/DELETE rejected |
| T03 | TOL1 secure-query-executor (90-day window, masking, HMAC IVR) | AC-3.3 | `evidence.test.ts` |
| T04 | TOL2 context-broker (hybrid retrieval, tampered-corpus exclusion) | AC-4.1 | `policy.test.ts` |
| T05 | TOL3 notification-service (idempotent) | AC-5.4 | `draft.test.ts` |
| T06 | TOL4 audit-logger (hash chain) | AC-5.3, AC-7.2 | `draft.test.ts`, `/api/audit/verify` |
| T07 | AGN1 Triage ATS1-7 | AC-2.1..2.3 | `triage.test.ts`, `eval/triage-eval.ts` |
| T08 | AGN2 Evidence ATS8-9 | AC-3.1, AC-3.2 | `evidence.test.ts`, `eval/evidence-eval.ts` |
| T09 | AGN3 Policy ATS10-11 + redress engine | AC-4.1..4.4 | `policy.test.ts`, `eval/policy-eval.ts` |
| T10 | AGN4 Draft ATS12-14, STP gate, letters, review routing | AC-5.1..5.4 | `draft.test.ts`, `eval/pipeline-eval.ts` |
| T11 | Persisting orchestrator, SLA sweep, HITL actions, RBAC | AC-6.7, AC-6.8 | `eval/api-smoke.ts` |
| T12 | REST API (Fastify) | AC-1.1..1.3 | `eval/api-smoke.ts` |
| T13 | Workbench: dashboard, table + filters, monitor, validation panel, audit viewer | AC-6.1..6.6 | `next build`, BFF smoke checks |
| T14 | Container files and compose (non-root, read-only, caps dropped) | - | manual review |
| T15 | Docs: README, plan, data model, test matrix, agent cards | - | - |
