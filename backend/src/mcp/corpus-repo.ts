// Read model behind TOL2 (Context Studio fixture): the DISP rule base, the precedent corpus and the links between them.
// Only the governed corpus is ever loaded (context-poisoning defence); an ungoverned/tampered corpus is unreachable by construction.
import type { PrismaClient } from "@clearview/db";
import type { IssueCategory } from "@clearview/db/domain";

export interface RuleNode {
  nodeId: string;
  title: string;
  text: string;
  topics: string[];
}
export interface PrecedentNode {
  nodeId: string;
  issueCategory: IssueCategory;
  outcome: "upheld" | "not_upheld";
  redressBand: "minor" | "moderate" | "severe" | "none";
  summary: string;
  ruleIds: string[];
}

export interface CorpusRepo {
  rules(): Promise<RuleNode[]>;
  /** Governed precedents for one issue category (metadata pre-filter before similarity search). */
  precedents(category: IssueCategory): Promise<PrecedentNode[]>;
}

export class FixtureCorpus implements CorpusRepo {
  constructor(private readonly ruleNodes: RuleNode[], private readonly precedentNodes: PrecedentNode[]) {}
  async rules(): Promise<RuleNode[]> {
    return this.ruleNodes;
  }
  async precedents(category: IssueCategory): Promise<PrecedentNode[]> {
    return this.precedentNodes.filter((p) => p.issueCategory === category);
  }
}

/** Loads the governed corpus once and serves it from memory (2.6k small rows). */
export class PrismaCorpus implements CorpusRepo {
  private cache: Promise<{ rules: RuleNode[]; byCategory: Map<string, PrecedentNode[]> }> | undefined;
  constructor(private readonly db: PrismaClient) {}

  private load(): NonNullable<PrismaCorpus["cache"]> {
    this.cache ??= (async () => {
      const [rules, precedents] = await Promise.all([
        this.db.dispRule.findMany({ orderBy: { nodeId: "asc" } }),
        this.db.precedent.findMany({ where: { corpus: "governed" }, include: { rules: true }, orderBy: { nodeId: "asc" } }),
      ]);
      const byCategory = new Map<string, PrecedentNode[]>();
      for (const p of precedents) {
        const node: PrecedentNode = {
          nodeId: p.nodeId, issueCategory: p.issueCategory as IssueCategory, outcome: p.outcome as PrecedentNode["outcome"], redressBand: p.redressBand as PrecedentNode["redressBand"],
          summary: p.summary, ruleIds: p.rules.map((r) => r.ruleId),
        };
        byCategory.set(p.issueCategory, [...(byCategory.get(p.issueCategory) ?? []), node]);
      }
      return { rules: rules.map((r) => ({ nodeId: r.nodeId, title: r.title, text: r.text, topics: r.topics as string[] })), byCategory };
    })();
    return this.cache;
  }
  async rules(): Promise<RuleNode[]> {
    return (await this.load()).rules;
  }
  async precedents(category: IssueCategory): Promise<PrecedentNode[]> {
    return (await this.load()).byCategory.get(category) ?? [];
  }
}
