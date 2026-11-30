# MCP Tool Register

All four tools are `build` status (`user-decided`). Field names are transcribed from the blueprint I/O schemas; `[synthesized]` marks fields added to make a contract complete.

## MCP Tools

| ID | Tool | Mode | Used by | Backend strategy |
| --- | --- | --- | --- | --- |
| TOL1 | secure-query-executor | build | AGN1 (ATS2), AGN2 (ATS8) | MCP server fronting the four mocked legacy systems; read-only, parameterised, PII-masked, 90-day scoped against fixtures. |
| TOL2 | context-broker-hybrid-query | build | AGN3 (ATS10) | MCP server for hybrid vector + graph retrieval against Context Studio (or seeded DISP/precedent fixture); citation-return contract enforced. |
| TOL3 | notification-service | build | AGN4 (ATS12, ATS14) | MCP server dispatching letters and HITL alerts; idempotency keys prevent duplicate dispatch. |
| TOL4 | audit-logger | build | AGN1 (ATS5), AGN3 (ATS10, ATS11), AGN4 (ATS12, ATS14) | New-build MCP server writing append-only, hash-chained audit records to PostgreSQL. |

## TOL1 — secure-query-executor

**Mode:** build. Executes parameterised, read-only queries against the four systems of record under governed access.

**Inputs:**
- `system_id` (enum(T24, CAMS, FSC, IVR)) — target system.
- `customer_id` (str) — customer identifier.
- `account_id` (str) — account/card/mortgage identifier.
- `query_type` (str) — query category (transactions, fees, chargebacks, interactions, transcript).
- `date_range` (dict{from: date, to: date}) — scoped window (≤ 90 days for T24).

**Outputs:**
- `record_set` ([dict]) — retrieved records.
- `source_system` (enum(T24, CAMS, FSC, IVR)) — provenance.
- `query_timestamp` (datetime) — retrieval time.
- `completeness_flag` (enum(complete, partial, failed)) — retrieval status.

**Side effects:** none (read-only). **Error expectations:** per-query timeout → retry twice → `completeness_flag=failed`, propagated as a partial package by AGN2. **Replacement boundary:** against mocked systems in the capstone; swap the fixture adapter for real OAuth 2.0 + mTLS connectors at deployment.

## TOL2 — context-broker-hybrid-query

**Mode:** build. Hybrid vector + graph retrieval over the FCA DISP rule base and upheld precedents to ground liability and redress.

**Inputs:**
- `issue_category` (enum — 6 taxonomy classes) — focuses retrieval.
- `evidence_summary` (str) — summarised evidence package.
- `redress_band` (enum(minor, moderate, severe)) [synthesized] — candidate severity to retrieve comparable precedents.
- `query_text` (str) — free-text grounding query.

**Outputs:**
- `applicable_rules` ([dict{rule_id, text}]) — matched DISP rules.
- `matched_precedents` ([dict{precedent_id, liability, redress_band}]) — comparable upheld precedents.
- `liability_band` (str) — suggested liability band.
- `confidence_score` (float) — grounding confidence.
- `citations` ([str]) — source node IDs; MUST be non-empty for any grounded determination.

**Side effects:** none (read-only). **Error expectations:** connection failure → circuit-break; the Policy Agent must NOT produce an ungrounded determination — escalate instead. **Replacement boundary:** points at Context Studio when available; otherwise backed by the seeded DISP rule + precedent fixture per the open-question default in `scope-decisions.md`.

## TOL3 — notification-service

**Mode:** build. Dispatches resolution letters (SRC / final response) and issues internal HITL escalation alerts.

**Inputs:**
- `case_id` (str) — case identifier.
- `recipient` (str) — customer or internal recipient.
- `channel` (enum(email, sms, letter, internal_alert)) — dispatch channel.
- `document_ref` (str) — reference to the generated letter.
- `template_id` (str) — DISP template (SRC or final response).
- `priority` (enum(P1, P2, P3)) — SLA priority.
- `idempotency_key` (str) [synthesized] — prevents duplicate dispatch.

**Outputs:**
- `dispatch_id` (str) — dispatch identifier.
- `status` (enum(dispatched, held, failed)) — dispatch status.
- `dispatched_at` (datetime) — dispatch time.

**Side effects:** write (external communication). For the capstone, records a dispatch confirmation against the case rather than contacting a live customer channel. **Error expectations:** idempotency conflict or callback failure → retry with the same key → on persistent failure, hold and alert; SLA/DISP deadline flagged. **Replacement boundary:** reused from Marketplace in production; built against the case store for the capstone.

## TOL4 — audit-logger

**Mode:** build. Writes immutable, tamper-proof audit records of every AI decision, context payload, confidence score, and HITL action.

**Inputs:**
- `case_id` (str) — case identifier.
- `step_id` (enum(ATS1..ATS14)) — step emitting the trace.
- `agent_id` (enum(AGN1, AGN2, AGN3, AGN4, ENG1)) — acting agent.
- `context_payload_ref` (str) — reference to the inference context.
- `decision_output` (dict) — decision with reasoning/citations.
- `confidence_score` (float) — self + eval confidence.
- `hitl_action` (Optional[str]) — HITL trigger and resolution if any.
- `model_version` (str) — model and prompt version.

**Outputs:**
- `trace_id` (str) — audit record identifier.
- `write_status` (enum(written, failed)) — write result.
- `immutable_hash` (str) — hash-chain value.

**Side effects:** append-only write; immutability enforced (WORM). **Error expectations:** a failed write (`write_status=failed` or hash-chain integrity failure) HARD-BLOCKS dispatch — no case closes without an immutable trace. **Replacement boundary:** writes to PostgreSQL in the capstone; the append-only contract and hash chain are preserved regardless of backing store.
