// Deterministic ATS13 letter provider (default LLM_PROVIDER=heuristic): fills the DISP template. A different provider (LLM)
// may write the prose, but the agent re-runs the mandatory-clause check on whatever comes back and falls back to this template.
import { renderLetter } from "./letter.js";
import type { LetterModel, LetterModelInput, LetterModelOutput } from "./types.js";

export class HeuristicLetterModel implements LetterModel {
  readonly name = "heuristic";

  async draft(i: LetterModelInput): Promise<LetterModelOutput> {
    return {
      body: renderLetter({
        template: i.template, displayName: i.display_name, caseId: i.case_id, category: i.category, outcome: i.outcome, scope: i.scope,
        redressPence: i.redress_pence, dispCitations: i.disp_citations, vulnerable: i.vulnerable, rationale: i.rationale,
      }),
      confidence: 0.97,
    };
  }
}
