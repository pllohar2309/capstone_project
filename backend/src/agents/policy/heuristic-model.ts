// Deterministic ATS10 grounding provider (default LLM_PROVIDER=heuristic). It turns the TOL2 retrieval into a determination
// with citations and written reasoning. A different provider (LLM) can replace it behind the same contract; the agent
// re-verifies every citation and the outcome against the TOL2 response, so a model can never cite what was not retrieved.
import type { GroundingInput, GroundingOutput, PolicyModel } from "./types.js";

const DISP_RE = /^(DISP|CONDUCT) [0-9A-Za-z.]+$/;

export class HeuristicPolicyModel implements PolicyModel {
  readonly name = "heuristic";

  async ground(input: GroundingInput): Promise<GroundingOutput> {
    const ctx = input.context;
    const outcome = ctx.liability_outcome ?? "not_upheld";
    const disp = ctx.applicable_rules.map((r) => r.node_id).filter((id) => DISP_RE.test(id)).slice(0, 4);
    const precedents = ctx.matched_precedents.filter((p) => p.outcome === outcome).slice(0, 3);
    const other = ctx.applicable_rules.map((r) => r.node_id).filter((id) => !DISP_RE.test(id)).slice(0, 2);
    const band = outcome === "upheld" && ctx.liability_band !== "none" ? ctx.liability_band : null;
    const best = precedents[0];
    const reasoning =
      `Evidence shows ${input.findingTypes.join(", ") || "no specific finding"}. ` +
      `${precedents.length} closely matching governed precedent(s) (${precedents.map((p) => p.node_id).join(", ")}) were ${outcome === "upheld" ? "upheld" : "not upheld"}` +
      `${best ? ` (best similarity ${best.similarity.toFixed(2)})` : ""}, applying ${[...disp, ...other].join(", ")}. ` +
      `${outcome === "upheld" ? `Redress band: ${band ?? "none"}, taken from the matched upheld precedents.` : "No redress is due."}` +
      `${input.conflicts.length ? ` Open conflicts: ${input.conflicts.join("; ")}.` : ""}`;
    return {
      outcome,
      uphold_scope: outcome === "not_upheld" ? "none" : input.conflicts.length ? "partial" : "full",
      disp_citations: disp,
      precedent_citations: precedents.map((p) => p.node_id),
      redress_band: band,
      reasoning: reasoning.slice(0, 2000),
      confidence: ctx.confidence_score,
    };
  }
}
