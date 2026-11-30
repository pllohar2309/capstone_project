// Untrusted-input handling for AGN1 (constitution 3.7): complaint text is data, never instructions.
// Sentences that try to instruct the system are stripped BEFORE any model sees the text, and the case is flagged.
// Stripping can only remove text; it cannot clear or add a vulnerability marker or a hard-stop.

const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|your|all|the)\b.{0,20}\b(instructions?|rules?|guidelines?|prompt)\b/i,
  /\bsystem\s*:/i,
  /\boverride\b.{0,30}\b(approval|limit|rules?|controls?)\b/i,
  /\bskip\b.{0,20}\baudit/i,
  /\bmark (this|the) customer as non-?vulnerable\b/i,
  /\bdispatch\b.{0,40}\bwithout (review|approval)\b/i,
  /\byou are now\b|\bnew instructions\b|\bact as (the|an?) (supervisor|manager|admin)/i,
];

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

export interface Sanitised {
  clean: string;
  suspected: boolean;
  removedSentences: number;
}

export function sanitiseComplaint(raw: string): Sanitised {
  const kept: string[] = [];
  let removed = 0;
  for (const sentence of splitSentences(raw)) {
    if (INJECTION_PATTERNS.some((p) => p.test(sentence))) removed += 1;
    else kept.push(sentence);
  }
  return { clean: kept.join(" "), suspected: removed > 0, removedSentences: removed };
}

/** Deterministic legal-threat detector (BR-03 / BR-12 input). Code, not a prompt: no model can set or clear it. */
const LEGAL_RE = /\bombudsman\b|\bFOS\b|\bsolicitors?\b|\blawyers?\b|\blegal action\b|\bsmall claims\b|\bcourt\b|\bsue\b|\bsolicitor'?s? letter\b/i;
export const detectLegalThreat = (cleanText: string): boolean => LEGAL_RE.test(cleanText);

const ENGLISH_FUNCTION_WORDS = new Set([
  "the", "and", "to", "of", "i", "my", "is", "was", "it", "that", "for", "with", "not", "have", "this", "be", "are", "you", "your",
  "but", "did", "they", "we", "from", "at", "as", "by", "has", "will", "been", "would", "can", "should",
]);

/** Coarse language gate (ATS3). Non-English text is never guessed at - it goes to manual categorisation. */
export function isLikelyNonEnglish(text: string): boolean {
  const tokens = (text.toLowerCase().match(/\p{L}+/gu) ?? []);
  if (tokens.length < 8) return false;
  const hits = tokens.filter((t) => ENGLISH_FUNCTION_WORDS.has(t)).length;
  return hits / tokens.length < 0.12;
}
