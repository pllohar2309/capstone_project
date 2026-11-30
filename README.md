# Clearview Retail Bank - Agentic Complaints Management

A 4-agent swarm (AGN1 Triage -> AGN2 Evidence -> AGN3 Policy -> AGN4 Draft) with a deterministic rule engine (ENG1), four MCP tools,
PostgreSQL 15, and a Next.js 15 + Carbon **Monitoring Workbench**. 300 synthetic complaints are seeded. Built spec-first: see `specs/`.

| Layer | What | Where |
|---|---|---|
| Agents | 14 atomic steps ATS1-ATS14 across AGN1-AGN4, plus ENG1 | `backend/src/agents`, `backend/src/engine` |
| MCP tools | TOL1 `secure-query-executor`, TOL2 `context-broker-hybrid-query`, TOL3 `notification-service`, TOL4 `audit-logger` | `backend/src/mcp` |
| Orchestrator + API | persisting pipeline, HITL actions, RBAC, SLA sweep, KPIs (Fastify 5) | `backend/src/orchestrator`, `backend/src/server.ts` |
| Data | Prisma schema, WORM hash-chained audit table, seed + ground truth | `db/` |
| Frontend | dashboard, complaints table, agent monitor, human validation panel, audit viewer | `frontend/` |
| Contracts | constitution, spec, JSON Schemas, MCP tool contracts, data model, test matrix | `specs/COMPLAINTS-01` |
| Context Studio | hybrid-query configuration and validation queries | `context-studio/`, `.bob/mcp.json` |

## Run it locally (no Docker needed)

Prerequisites: Node >= 22.12 (tested on 26), npm.

```bash
npm ci
cp .env.example .env            # then fill in the <generate...> values:
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # run once per secret

npm run db:embedded             # dev-only embedded PostgreSQL 15 on 127.0.0.1:5432 (leave running)
npm run db:migrate && npm run db:seed          # schema + WORM audit triggers + 300 complaints
npm run backend:dev             # API on http://127.0.0.1:4000
npm run frontend:build && npm run start -w frontend    # workbench on http://127.0.0.1:3000
```

Open http://127.0.0.1:3000, sign in as a persona, and click **Process pending complaints** on the dashboard (about 20 s for all 300).
Personas: analyst (up to GBP 50), vulnerable-customer specialist, lead (GBP 250), manager and ops manager (GBP 1,000), compliance (unlimited).

## Run it with containers

```bash
podman login registry.redhat.io
podman compose up --build       # db, migrate+seed, backend, frontend; ports bound to 127.0.0.1 only
```

All services run as non-root, read-only root filesystem, all capabilities dropped, on UBI/RHEL images from `registry.redhat.io`.

## Verify

```bash
npm run typecheck
npm test                        # unit tests: agents, ENG1 gate, audit chain, letter clauses
npm run eval                    # 300-case pipeline evaluation against independent ground truth
npm run smoke -w backend        # live API check: RBAC, BR-04, BR-08, AC-6.7, letter sanitising (API must be running)
```

## Business rules enforced in code (not prompts)

BR-01 any marker pauses for a human - BR-02 STP only at aggregate confidence >= 0.90 with no hard-stop - BR-03 hard-stops: vulnerable marker,
redress strictly > GBP 150.00 (integer pence), legal threat, FCA deadline < 48h - BR-04 no dispatch without a successful audit write (else `on_hold`) -
BR-05 evidence needs `source_system` + `record_id` - BR-06 no determination without a DISP and a precedent citation - BR-07 redress = verified loss + band payout -
BR-08 approval ceilings 50/250/1000 with auto-escalation one tier - BR-09..12 review SLAs (breach -> `on_hold` and escalate) - BR-13..15 SRC / final response / deadline.

## Security notes

* Services bind to `127.0.0.1` (the config loader refuses wildcard addresses). Secrets only from the environment; `.env` is git-ignored.
* Browser -> Next.js BFF -> API. The service API key and session token never reach browser JavaScript (httpOnly, SameSite=Strict cookie, CSRF header).
* RBAC and the approval matrix are enforced server-side; inputs are validated with zod; errors to clients are generic; logs are structured and PII-masked.
* `audit_record` rejects UPDATE/DELETE/TRUNCATE in the database and is hash-chained (`/api/audit/verify`).
* IVR transcripts are HMAC-verified; unsigned transcripts and a poisoned precedent corpus are excluded (context-poisoning defence).

## Scope decisions

Mocked: T24, CAMS, FSC, IVR, notification channels. Deferred: production OAuth/mTLS/PCI, Control Tower, external FOS handoff, OIDC/SAML (a dev persona
login stands in). The default `heuristic` model provider is deterministic and offline; the provider interfaces (`backend/src/agents/*/types.ts`) and
prompt contracts (`agents/prompts`) allow an OpenAI-compatible LLM to be added without touching the rules.
