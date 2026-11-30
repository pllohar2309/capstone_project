# Constitution - Clearview Agentic Complaints Management

Governing principles for every artefact in this repository. Spec-Driven Development (SDD) gate order is
`constitution -> spec -> plan -> tasks -> code`; nothing later in the chain is written before the earlier one is frozen.

## 1. Regulatory controls are code, not prompts
1. The three HITL hard-stops (BR-03) are enforced by deterministic code in the Rule Engine (ENG1).
   No LLM output can set, clear, or bypass a hard-stop flag.
   - vulnerable marker present or ambiguous (ATS5)
   - calculated redress strictly `> £150.00` (ATS11) - compared in integer pence; `£150.01` MUST trigger
   - legal-threat flag OR FCA deadline `< 48h` remaining (ATS12)
2. STP requires `aggregate_confidence >= 0.90` AND no hard-stop (BR-02).
3. A successful `audit-logger` write MUST precede every dispatch. A failed write hard-blocks the case (BR-04).
4. Ambiguous vulnerability markers flag-and-pause. They are never suppressed (BR-01).

## 2. Grounding contract
1. AGN3 never asserts a liability determination without >=1 FCA DISP rule citation AND >=1 precedent citation (BR-06).
2. If Context Studio / `context-broker-hybrid-query` is unavailable or grounding confidence is below the floor,
   AGN3 escalates; it never fabricates a determination.
3. Every evidence item cites `source_system` + `record_id` (BR-05). Conflicts are annotated, never invented.

## 3. Security (IBM Bob security rules apply)
1. No secrets in code or VCS. Configuration via environment variables. `.env` is git-ignored.
2. Services bind to `127.0.0.1` only. TLS 1.2+ (1.3 preferred) is terminated at the ingress in any non-local deployment.
3. All input is validated server-side (zod / JSON Schema), SQL is parameterised (Prisma), outputs are encoded/sanitised.
4. RBAC is enforced server-side on every state-changing request. Errors returned to clients are generic; details go to logs.
5. Logs are structured JSON and never contain tokens, passwords, or raw PII beyond case/record identifiers.
6. Containers use Red Hat UBI minimal images, run non-root, read-only root FS, all capabilities dropped.
7. Complaint free text is untrusted data. It is delimited as data in prompts and can never act as instructions.

## 4. Specification-first
1. JSON Schemas (`specs/COMPLAINTS-01/contracts/schemas`), MCP tool specs, prompt contracts (`agents/prompts`) and the
   OpenAPI contract are the source of truth. Runtime validates agent outputs against these schemas.
2. Contract changes are additive. Handshake field names in `data-contracts.md` are preserved.
3. Evaluation ground truth (300 cases) is defined from the spec, independently of the implementation.

## 5. Observability and audit
1. Every one of ATS1-ATS14 emits an `AuditRecord` (hash-chained, append-only, WORM triggers in PostgreSQL).
2. Every MCP tool call is logged (tool, case, status, latency).
3. Reliability targets are measured by the eval harness: deterministic backbone 99.9%, Policy citation coverage 100%.

## 6. Scope discipline
Full tier. Mocked: T24, CAMS, Salesforce FSC, Verint IVR. Real-by-contract: Context Studio through TOL2 with a seeded
DISP + precedent fixture as the documented fallback. Deferred: production OAuth/mTLS/PCI connectors, Control Tower wiring,
external FOS/Ombudsman handoff beyond the "Escalate to Investigations" ticket, OIDC/SAML SSO (dev persona login stands in).
