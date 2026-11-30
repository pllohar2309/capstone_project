// TOL2 context-broker-hybrid-query (read-only). Hybrid vector + graph retrieval over the FCA DISP rule base and the
// governed precedent corpus (Context Studio fixture). Citation contract: nothing is returned without a source node id.
//
//   1. metadata pre-filter : precedents of the requested issue_category from the governed corpus only
//   2. vector leg          : TF-IDF cosine of query_text (+ evidence_summary, down-weighted) against precedent summaries
//   3. graph leg           : matched precedents -> the rules they were decided under
//   4. liability           : similarity-weighted vote for outcome, and for the redress band among upheld matches
//   5. confidence          : evidence of match (top similarities) x agreement of the vote. Low when nothing close exists.
import type { McpServer } from "@modelcontextprotocol/server";
import type { IssueCategory } from "@clearview/db/domain";
import type { CorpusRepo, RuleNode } from "./corpus-repo.js";
import { VectorIndex, expandRules, queryVector } from "./retrieval.js";
import { createToolServer } from "./tool-server.js";

export interface ContextQueryInput {
  issue_category: IssueCategory;
  evidence_summary: string;
  redress_band?: "minor" | "moderate" | "severe";
  query_text: string;
  top_k?: number;
}

export interface ContextQueryOutput extends Record<string, unknown> {
  applicable_rules: { node_id: string; title: string; text: string }[];
  matched_precedents: { node_id: string; similarity: number; outcome: "upheld" | "not_upheld"; redress_band: "minor" | "moderate" | "severe" | "none"; summary?: string }[];
  liability_band: "minor" | "moderate" | "severe" | "none";
  liability_outcome?: "upheld" | "not_upheld";
  confidence_score: number;
  citations: string[];
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const BAND_ORDER = ["minor", "moderate", "severe"] as const;

export interface ContextBrokerDeps {
  corpus: CorpusRepo;
  log?: (e: Record<string, unknown>) => void;
}

export function createContextQueryHandler(deps: ContextBrokerDeps): (input: ContextQueryInput) => Promise<ContextQueryOutput> {
  const indexes = new Map<IssueCategory, Promise<VectorIndex>>();
  const indexFor = (category: IssueCategory): Promise<VectorIndex> => {
    let idx = indexes.get(category);
    if (!idx) {
      idx = deps.corpus.precedents(category).then((p) => new VectorIndex(p));
      indexes.set(category, idx);
    }
    return idx;
  };

  return async (input) => {
    const topK = input.top_k ?? 5;
    const [index, allRules] = await Promise.all([indexFor(input.issue_category), deps.corpus.rules()]);
    const matches = index.search(queryVector(input.query_text, input.evidence_summary), topK).filter((m) => m.similarity > 0);

    const empty = matches.length === 0;
    let outcome: "upheld" | "not_upheld" | undefined;
    let confidence = 0;
    let band: ContextQueryOutput["liability_band"] = "none";
    if (!empty) {
      const w = { upheld: 0, not_upheld: 0 };
      for (const m of matches) w[m.node.outcome] += m.similarity;
      const total = w.upheld + w.not_upheld;
      outcome = w.upheld >= w.not_upheld ? "upheld" : "not_upheld";
      const agreement = total === 0 ? 0 : Math.max(w.upheld, w.not_upheld) / total;
      const strength = matches.slice(0, 3).reduce((s, m) => s + m.similarity, 0) / Math.min(3, matches.length);
      confidence = r3(Math.min(1, strength * agreement * 1.25));
      if (outcome === "upheld") {
        const bw: Record<string, number> = { minor: 0, moderate: 0, severe: 0 };
        for (const m of matches) if (m.node.outcome === "upheld" && m.node.redressBand !== "none") bw[m.node.redressBand] = (bw[m.node.redressBand] ?? 0) + m.similarity;
        // ties resolve to the LOWER band (conservative for redress sizing is reviewed by humans above GBP 150 anyway)
        band = BAND_ORDER.reduce((best, b) => ((bw[b] ?? 0) > (bw[best] ?? 0) ? b : best), "minor" as (typeof BAND_ORDER)[number]);
        if ((bw[band] ?? 0) === 0) band = "none";
      }
    }

    const rules: RuleNode[] = expandRules(matches, allRules).slice(0, 8);
    // unconditional baseline: the rule governing complaint handling for every determination
    const baseline = allRules.find((r) => r.nodeId === "DISP 1.4.1");
    if (baseline && !rules.some((r) => r.nodeId === baseline.nodeId)) rules.push(baseline);

    const out: ContextQueryOutput = {
      applicable_rules: rules.map((r) => ({ node_id: r.nodeId, title: r.title, text: r.text })),
      matched_precedents: matches.map((m) => ({ node_id: m.node.nodeId, similarity: r3(m.similarity), outcome: m.node.outcome, redress_band: m.node.redressBand, summary: m.node.summary })),
      liability_band: band,
      ...(outcome ? { liability_outcome: outcome } : {}),
      confidence_score: confidence,
      citations: [...rules.map((r) => r.nodeId), ...matches.map((m) => m.node.nodeId)],
    };
    deps.log?.({ level: "info", msg: "context query", category: input.issue_category, matches: matches.length, confidence: confidence });
    return out;
  };
}

export function createContextBrokerServer(deps: ContextBrokerDeps): McpServer {
  return createToolServer<ContextQueryInput, ContextQueryOutput>("context-broker-hybrid-query", createContextQueryHandler(deps), deps.log);
}
