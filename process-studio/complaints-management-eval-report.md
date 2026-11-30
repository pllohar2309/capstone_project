# Semantic eval report — complaints-management.md

> System 2 (semantic, LLM-as-judge). **Report-only** — these findings do not block delivery or trigger repair.

- **Overall score:** 67% (PASS 2 / FAIL 1 / ERROR 0 / SKIP 0)
- **Judge model:** `litellm:claude-opus-4-8`
- **Artefact hash:** `e5e3a8bc3e2c8107`
- **Run at:** 2026-11-25T18:20:40.873749+00:00 (12255 ms)

## Results

| Rule | Category | State | Score | Threshold | Reason |
|------|----------|-------|-------|-----------|--------|
| no-hallucination | accuracy | **FAIL** | 1.00 | ≤ 0.20 | The score is 1.00 because the actual output perfectly aligns with the contexts, with no contradictions present. It faithfully grounds all named entities from the source SOP for Clearview Retail Bank plc, correctly carrying through the cl... |
| blueprint-consistency | accuracy | PASS | 0.90 | ≥ 0.70 | The blueprint maintains strong cross-phase consistency and faithful grounding. IDs defined in Phase 1 (ATS1–14, AGN1–4, DPS1–6, TOL1–4) are referenced consistently throughout later phases with no contradictions — e.g., the four MCP tools... |
| domain-plausibility | accuracy | PASS | 0.90 | ≥ 0.70 | The blueprint is highly coherent and domain-realistic for FCA-regulated UK retail banking complaints. Process steps (intake, triage, evidence gathering, DISP liability determination, redress, dispatch), roles (Vulnerable Customer Special... |
