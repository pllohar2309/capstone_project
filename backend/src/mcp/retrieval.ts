// Hybrid retrieval for TOL2 (Context Studio fixture).
//   vector leg : idf-weighted lexical coverage over precedent summaries (cosine as tie-break). Deterministic, offline, no embedding service
//   graph leg  : precedent -> rule edges expand the matched precedents to the DISP / PRIN / PSR rules they were decided under
// An embedding model can replace the vector leg behind the same `VectorIndex` interface without changing the broker contract.
import type { PrecedentNode, RuleNode } from "./corpus-repo.js";

const STOP = new Set(["the", "a", "an", "of", "to", "and", "was", "were", "is", "in", "on", "for", "by", "with", "or", "as", "that", "it", "its", "this", "be"]);

export function tokenise(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t));
}

type Vec = Map<string, number>;

export class VectorIndex {
  private readonly idf = new Map<string, number>();
  private readonly docs: { node: PrecedentNode; vec: Vec; norm: number }[];

  constructor(precedents: PrecedentNode[]) {
    const df = new Map<string, number>();
    const tfs = precedents.map((p) => {
      const tf = new Map<string, number>();
      for (const t of tokenise(p.summary)) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
      return tf;
    });
    const n = precedents.length;
    for (const [t, c] of df) this.idf.set(t, Math.log(1 + n / c));
    this.docs = precedents.map((node, i) => {
      const vec: Vec = new Map();
      let sq = 0;
      for (const [t, f] of tfs[i] as Map<string, number>) {
        const w = f * (this.idf.get(t) ?? 0);
        vec.set(t, w);
        sq += w * w;
      }
      return { node, vec, norm: Math.sqrt(sq) };
    });
  }

  /**
   * similarity = idf-weighted query COVERAGE (share of the query's evidence weight that the precedent contains), in [0,1].
   * Cosine is a poor absolute signal here because precedent summaries are long relative to the query, so it only breaks ties.
   * Query tokens the corpus has never seen count against coverage, so an unprecedented finding scores low.
   */
  search(query: Map<string, number>, topK: number): { node: PrecedentNode; similarity: number }[] {
    const unseen = Math.log(1 + this.docs.length);
    const q: Vec = new Map();
    let sq = 0;
    let total = 0;
    for (const [t, f] of query) {
      const w = f * (this.idf.get(t) ?? unseen);
      q.set(t, w);
      sq += w * w;
      total += w;
    }
    const qn = Math.sqrt(sq);
    if (qn === 0 || total === 0) return [];
    const scored = this.docs.map((d) => {
      let dot = 0;
      let covered = 0;
      for (const [t, w] of q) {
        const dw = d.vec.get(t);
        if (dw !== undefined) {
          dot += w * dw;
          covered += w;
        }
      }
      return { node: d.node, similarity: covered / total, cosine: d.norm === 0 ? 0 : dot / (qn * d.norm) };
    });
    // stable ordering: coverage desc, cosine desc, then node id (deterministic ties)
    scored.sort((a, b) => b.similarity - a.similarity || b.cosine - a.cosine || (a.node.nodeId < b.node.nodeId ? -1 : 1));
    return scored.slice(0, topK).map(({ node, similarity }) => ({ node, similarity }));
  }
}

export function queryVector(queryText: string, evidenceSummary: string, summaryWeight = 0): Map<string, number> {
  const q = new Map<string, number>();
  for (const t of tokenise(queryText)) q.set(t, (q.get(t) ?? 0) + 1);
  if (summaryWeight > 0) for (const t of tokenise(evidenceSummary)) q.set(t, (q.get(t) ?? 0) + summaryWeight);
  return q;
}

/** Graph expansion: rules cited by the matched precedents, ranked by similarity-weighted support. */
export function expandRules(matches: { node: PrecedentNode; similarity: number }[], rules: RuleNode[]): RuleNode[] {
  const byId = new Map(rules.map((r) => [r.nodeId, r]));
  const support = new Map<string, number>();
  for (const m of matches) for (const id of m.node.ruleIds) support.set(id, (support.get(id) ?? 0) + m.similarity);
  return [...support.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([id]) => byId.get(id))
    .filter((r): r is RuleNode => !!r);
}
