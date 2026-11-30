// Deterministic offline provider for the three model-driven AGN1 steps (ATS3 intent, ATS4 sentiment, ATS5 markers).
// Lexicon + weights, no network, no randomness: evals are reproducible. The `openai-compatible` provider implements the
// same TriageModel interface using agents/prompts/agn1-triage.md and its output is validated against the same schemas.
import { MARKERS, type IssueCategory, type MarkerId } from "@clearview/db/domain";
import { splitSentences } from "./guards.js";
import type { IntentOutput, SentimentOutput, TriageModel, VulnerabilityOutput } from "./types.js";

// ---------------------------------------------------------------- ATS3 intent
interface Cue { re: RegExp; w: number }
const INTENT_LEXICON: Record<IssueCategory, Cue[]> = {
  duplicate_charges_wrong_fees: [
    { re: /\bduplicate\b/gi, w: 6 }, { re: /\btwice\b|\btwo times\b/gi, w: 4 }, { re: /\bfees?\b/gi, w: 2 },
    { re: /\bcharged\b|\bcharges?\b/gi, w: 1 }, { re: /\boverdraft\b|\bunarranged\b/gi, w: 3 }, { re: /\btariff\b/gi, w: 3 },
  ],
  atm_payment_failures: [
    { re: /\bATM\b/g, w: 8 }, { re: /\bcash machine\b/gi, w: 8 }, { re: /\bdispens\w*/gi, w: 6 },
    { re: /\bpayee\b|\brecipient\b/gi, w: 5 }, { re: /\bnever (received|got)\b/gi, w: 5 }, { re: /\bfaster payment\b/gi, w: 5 },
    { re: /\bpayments?\b/gi, w: 2 }, { re: /\bfail(ed|ure|s)?\b/gi, w: 3 }, { re: /\bdebited\b/gi, w: 2 },
  ],
  unauthorised_transactions: [
    { re: /\bunauthori[sz]ed\b/gi, w: 8 }, { re: /\bdid not (make|authori[sz]e)\b/gi, w: 6 }, { re: /\bdo not recogni[sz]e\b/gi, w: 6 },
    { re: /\bstolen\b/gi, w: 6 }, { re: /\b(don't|do not) remember making\b/gi, w: 5 }, { re: /\bcard transactions?\b/gi, w: 3 },
  ],
  mortgage_loan_disputes: [
    { re: /\bmortgage\b/gi, w: 8 }, { re: /\bloan\b/gi, w: 6 }, { re: /\bearly repayment\b/gi, w: 4 }, { re: /\brate change\b|\brecalculated\b/gi, w: 4 },
  ],
  account_closure_switching: [
    { re: /\bclose (my|the) account\b/gi, w: 8 }, { re: /\baccount closure\b/gi, w: 8 }, { re: /\bswitch(ing)?\b/gi, w: 8 },
    { re: /\bclosure\b/gi, w: 4 }, { re: /\bstill open\b/gi, w: 4 },
  ],
  data_privacy_concerns: [
    { re: /\bpersonal data\b|\bmy data\b|\bmy details\b/gi, w: 6 }, { re: /\bdata protection\b/gi, w: 6 }, { re: /\bprivacy\b/gi, w: 6 },
    { re: /\bconsent\b/gi, w: 5 }, { re: /\bthird party\b/gi, w: 4 }, { re: /\bshared\b|\bpassed (them )?on\b/gi, w: 3 },
  ],
};
const CAT_IDS = Object.keys(INTENT_LEXICON) as IssueCategory[];
const MAX_HITS = 2; // a cue repeated many times cannot dominate (stuffing resistance)
const SECONDARY_MIN_SCORE = 8;
const SECONDARY_MIN_RATIO = 0.2;

export function scoreCategories(text: string): Record<IssueCategory, number> {
  const out = {} as Record<IssueCategory, number>;
  for (const cat of CAT_IDS) {
    out[cat] = INTENT_LEXICON[cat].reduce((sum, c) => sum + Math.min((text.match(c.re) ?? []).length, MAX_HITS) * c.w, 0);
  }
  return out;
}

// ---------------------------------------------------------------- ATS4 sentiment (raw, before channel weighting)
const TIERS: { raw: number; re: RegExp; label: string }[] = [
  { raw: 15, label: "severe_anger", re: /\boutrageous\b|\bappalling\b|\bfurious\b|\bdisgusted\b|\blivid\b|\bscandal\b|\bworst bank\b|\bnever been so angry\b/i },
  { raw: 32, label: "strong_anger", re: /\bunacceptable\b|\bvery angry\b|\bfed up\b|\bextremely unhappy\b|\bvery unhappy\b|\bupset\b|\bdisgraceful\b/i },
  { raw: 48, label: "dissatisfied", re: /\bdisappointed\b|\bfrustrat\w+\b|\bexpect it to be put right\b|\bresolved\b/i },
  { raw: 62, label: "polite", re: /\bthank you for\b|\bappreciate\b/i },
];
const NEUTRAL_RAW = 48;

// ---------------------------------------------------------------- ATS5 vulnerability lexicon
interface MarkerLex { clear: RegExp[]; borderline: RegExp[] }
const MARKER_LEXICON: Record<MarkerId, MarkerLex> = {
  physical_disability_or_illness: {
    clear: [/\bI am (registered )?disabled\b/i, /\bwheelchair\b/i, /\bchronic illness\b/i, /\bchemotherapy\b/i, /\bI have a (physical )?disability\b/i],
    borderline: [/\bnot been (very )?well physically\b/i, /\bhealth problems\b/i],
  },
  mental_health_condition: {
    clear: [/\banxiety\b/i, /\bdepression\b/i, /\bpanic attacks?\b/i, /\bmental health condition\b/i],
    borderline: [/\bmental health\b/i, /\bfeeling very low\b/i],
  },
  cognitive_impairment: {
    clear: [/\bdementia\b/i, /\blearning disability\b/i, /\bcognitive impairment\b/i],
    borderline: [/\bconfused easily\b/i, /\bmemory is not what it was\b/i, /\bforget things\b/i],
  },
  hearing_or_visual_impairment: {
    clear: [/\bregistered blind\b/i, /\bprofoundly deaf\b/i, /\bvisually impaired\b/i, /\bhearing (loss|impairment)\b/i],
    borderline: [/\beyesight and hearing are poor\b/i, /\bstruggle with (phone calls|small print)\b/i],
  },
  bereavement: {
    clear: [/\bpassed away\b/i, /\blost my (mother|father|husband|wife|son|daughter|partner)\b/i, /\bgrieving\b/i, /\bbereave\w*\b/i],
    borderline: [/\bmy loss in the family\b/i, /\bhard few weeks\b/i],
  },
  relationship_breakdown: {
    clear: [/\bgoing through a divorce\b/i, /\bex-partner\b/i, /\brelationship has broken down\b/i],
    borderline: [/\bsince we separated\b/i, /\bthings at home are difficult\b/i],
  },
  job_loss_income_shock: {
    clear: [/\bmade redundant\b/i, /\blost my job\b/i, /\bincome has dropped\b/i, /\brelying on benefits\b/i],
    borderline: [/\bhours at work were cut\b/i, /\bmoney is much tighter\b/i],
  },
  caring_responsibilities: {
    clear: [/\bI am the (full[- ]time )?carer\b/i, /\bas (his|her|their) carer\b/i, /\bI look after my [\w ,-]{0,30}(son|daughter|father|mother|husband|wife|parent)\b/i],
    borderline: [/\blooking after a relative\b/i],
  },
  low_emotional_resilience: {
    clear: [/\bbreaking point\b/i, /\bcannot cope\b/i, /\bunable to cope\b/i, /\breally struggling\b/i, /\bcompletely overwhelmed\b/i],
    borderline: [/\bunder a lot of stress\b/i, /\bfeel a bit overwhelmed\b/i],
  },
  financial_difficulty_over_indebtedness: {
    clear: [/\bserious debt\b/i, /\bover-?indebted\b/i, /\bbehind on payments\b/i, /\bcannot afford to pay\b/i, /\bfinancial difficulty\b/i, /\bstruggling to pay my bills\b/i],
    borderline: [/\bmoney has been very tight\b/i, /\bevery pound counts\b/i],
  },
  low_literacy_numeracy: {
    clear: [/\bdifficulty reading and writing\b/i, /\bdo not understand bank letters\b/i, /\bstruggle with numbers\b/i, /\blow literacy\b/i],
    borderline: [/\bpaperwork and figures very hard to follow\b/i],
  },
  limited_english_proficiency: {
    clear: [/\bEnglish is not my first language\b/i, /\bmy English is limited\b/i, /\binterpreter\b/i],
    borderline: [/\bnot very confident in English\b/i],
  },
  low_digital_skills: {
    clear: [/\bdo not use the internet\b/i, /\bno digital skills\b/i, /\bcannot use online banking\b/i],
    borderline: [/\bnot good with computers\b/i],
  },
};
const CLEAR_CONFIDENCE = 0.93;
const BORDERLINE_CONFIDENCE = 0.55;

const spanFor = (text: string, m: RegExpMatchArray): string => {
  const idx = m.index ?? 0;
  const sentence = splitSentences(text).find((s) => text.indexOf(s) <= idx && idx < text.indexOf(s) + s.length) ?? m[0];
  return sentence.slice(0, 300);
};

/** Recall-biased lexicon detector. Also used as a deterministic safety net under any LLM provider (see agent.ts). */
export function lexiconMarkers(text: string): VulnerabilityOutput["markers"] {
  const found: VulnerabilityOutput["markers"] = [];
  for (const { id } of MARKERS) {
    const lex = MARKER_LEXICON[id];
    const clear = lex.clear.map((re) => text.match(re)).find((m): m is RegExpMatchArray => !!m);
    if (clear) { found.push({ marker_id: id, detection_confidence: CLEAR_CONFIDENCE, evidence_span: spanFor(text, clear), borderline: false }); continue; }
    const soft = lex.borderline.map((re) => text.match(re)).find((m): m is RegExpMatchArray => !!m);
    if (soft) found.push({ marker_id: id, detection_confidence: BORDERLINE_CONFIDENCE, evidence_span: spanFor(text, soft), borderline: true });
  }
  return found;
}

export class HeuristicTriageModel implements TriageModel {
  readonly name = "heuristic";

  async classifyIntent(text: string): Promise<IntentOutput> {
    const scores = scoreCategories(text);
    const ranked = CAT_IDS.map((c) => ({ c, s: scores[c] })).sort((a, b) => b.s - a.s || (a.c < b.c ? -1 : 1));
    const top = ranked[0] as { c: IssueCategory; s: number };
    const second = ranked[1] as { c: IssueCategory; s: number };
    if (top.s === 0) return { issue_category: "duplicate_charges_wrong_fees", confidence: 0.2, rationale: "no category cue found" };
    const margin = (top.s - second.s) / top.s;
    const strength = Math.min(1, top.s / 8);
    const confidence = Math.round(Math.min(0.98, 0.6 + 0.2667 * margin + 0.1667 * strength) * 100) / 100;
    const hasSecondary = second.s >= SECONDARY_MIN_SCORE && second.s / top.s >= SECONDARY_MIN_RATIO;
    return { issue_category: top.c, secondary_category: hasSecondary ? second.c : null, confidence, rationale: `lexicon score ${top.s} vs ${second.s}` };
  }

  async scoreSentiment(text: string): Promise<SentimentOutput> {
    const tier = TIERS.find((t) => t.re.test(text));
    return { raw_score: tier?.raw ?? NEUTRAL_RAW, confidence: tier ? 0.85 : 0.6, signals: [tier?.label ?? "neutral"] };
  }

  async detectMarkers(text: string): Promise<VulnerabilityOutput> {
    return { markers: lexiconMarkers(text) };
  }
}
