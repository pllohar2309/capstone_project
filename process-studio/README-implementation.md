# Clearview Complaints Management Implementation Payload

## What This Is

This is method-neutral Enterprise App Kit source material generated from the Clearview Retail Bank plc complaints management EAEF Layer 2 blueprint. It carries complementary implementation payload files: the implementation brief, user-decided scope, integration decisions, the agent and MCP tool registers, business rules, data contracts, and the repository topology (`repos.yaml`). It is the **payload** only — not the Enterprise App Kit zip, not code, and not a rewritten blueprint.

## Scope Captured

- **Build tier:** Full — all four agents (AGN1 Triage, AGN2 Evidence, AGN3 Policy, AGN4 Draft) plus the Deterministic Rule Engine, full end-to-end orchestration, STP at ≥90% confidence, and all three mandatory HITL hard-stops.
- **Integration:** four legacy systems (Temenos T24, FIS CAMS, Salesforce FSC, Verint IVR) mocked with fixtures; Context Studio integrated via `context-broker-hybrid-query`; all four MCP tools built; Monitoring Workbench built.
- **Repository:** single repo `fde-capstone-complaints` (`/context-studio/`, `/process-studio/`, `/specs/`, `/agents/`, `/frontend/`, `/backend/`, `/db/`).
- **Stack:** Next.js 15 + Carbon Design System frontend; Python/Node.js backend orchestrator; PostgreSQL 15 + Prisma (300 seeded synthetic complaints); four MCP tool endpoints; Docker Compose.
- **UX:** full web app Monitoring Workbench with KPI cards, filterable complaint table, agent execution monitor, audit trail viewer, inline letter editor, and the Human Validation Panel.

## Blueprint Source

Process Studio packaging injects the authoritative blueprint snapshot under `payload/blueprint/` (`blueprint.md` plus `blueprint-metadata.json`). This generator does not emit a rewritten blueprint copy. Payload files are self-contained — they inline the decisions, rules, and contracts needed for the build and do not point back to blueprint section numbers.

## Downstream Synthesis

Dedicated downstream workflows can create synthesis and navigation artifacts later from the blueprint snapshot and these payload files. Those are derived from this payload; they are not part of this generator output.

## Method Ownership

Use this payload with the App Kit method selected at setup time. Spec Kit, OpenSpec, BMAD, and native App Kit adapters create their own method-native planning artifacts (feature specs, proposals, stories, tasks) from this source. The coding agent is the architect: this payload specifies *what must be built and what the contracts are* — it deliberately does not prescribe target file layouts, scaffolding commands, class structures, full prompts, or orchestration code.

## Deliberately Deferred to Method / Coding Agent

- Production OAuth 2.0 / mTLS / PCI-DSS connectivity to the four real systems (fixtures used for the capstone).
- Control Tower observability wiring (structured logging used; Monitoring Workbench panels remain in scope).
- The exact category→severity-band mapping for redress (open question in `business-rules.md`; default derives the band from the grounded precedent).
