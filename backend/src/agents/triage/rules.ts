// Deterministic AGN1 rules (ENG1-owned steps ATS1/2/6/7 and the channel-weighting half of ATS4).
// Nothing here is model-driven: an LLM can never change an SLA tier, a route or a duplicate decision.
import {
  DEDUP_WINDOW_DAYS, DEADLINE_HARD_STOP_HOURS, GENERAL_QUEUE, ROUTING_TABLE, hoursBetween,
  type Channel, type IssueCategory, type SlaTier,
} from "@clearview/db/domain";
import type { OpenCaseRef, TriageInput } from "./types.js";

/**
 * Channel weighting (ATS4). Points added to the raw text sentiment: customers who escalate in public (social)
 * or by phone are, on average, more distressed than their words suggest; branch customers less so. 0 = most negative.
 */
export const CHANNEL_WEIGHT: Record<Channel, number> = { call_centre: -5, social_media: -10, branch: 3, email: 0, mobile_app: 0 };
/** An explicit legal threat is a sentiment signal in its own right (applied in code so a model cannot omit it). */
export const LEGAL_THREAT_PENALTY = 10;

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function weightSentiment(rawScore: number, channel: Channel, legalThreat: boolean): number {
  return clamp(Math.round(rawScore + CHANNEL_WEIGHT[channel] - (legalThreat ? LEGAL_THREAT_PENALTY : 0)), 0, 100);
}

export interface SlaFacts {
  vulnerable: boolean;
  legalThreat: boolean;
  hoursToDeadline: number;
  sentiment: number;
  category: IssueCategory | null;
}

/**
 * ATS6 priority matrix (plan.md section 5):
 *   P1  vulnerable marker (confirmed or borderline) | legal threat | < 48h to FCA deadline | sentiment <= 20
 *   P2  sentiment <= 45 | unauthorised-transactions or mortgage category | < 96h to deadline
 *   P3  everything else
 */
export function assignSla(f: SlaFacts): { tier: SlaTier; reasons: string[] } {
  const p1: string[] = [];
  if (f.vulnerable) p1.push("vulnerable_marker");
  if (f.legalThreat) p1.push("legal_threat");
  if (f.hoursToDeadline < DEADLINE_HARD_STOP_HOURS) p1.push("deadline_under_48h");
  if (f.sentiment <= 20) p1.push("sentiment_le_20");
  if (p1.length) return { tier: "P1", reasons: p1 };
  const p2: string[] = [];
  if (f.sentiment <= 45) p2.push("sentiment_le_45");
  if (f.category === "unauthorised_transactions" || f.category === "mortgage_loan_disputes") p2.push("high_risk_category");
  if (f.hoursToDeadline < 96) p2.push("deadline_under_96h");
  if (p2.length) return { tier: "P2", reasons: p2 };
  return { tier: "P3", reasons: ["default"] };
}

/** ATS7. Category decides the owning team; an uncategorised case goes to the general triage queue (never guessed). */
export const routeCase = (category: IssueCategory | null): string => (category ? ROUTING_TABLE[category] : GENERAL_QUEUE);

/**
 * ATS2 duplicate check: same customer + overlapping account + same category inside the dedup window, against a case
 * that was ingested EARLIER (lower case id; ids are sequential). Returns the original case id, or null.
 */
export function findDuplicate(input: TriageInput, category: IssueCategory | null, others: OpenCaseRef[]): string | null {
  if (!category) return null;
  const mine = new Set(input.accountIds);
  const matches = others
    .filter((o) => o.caseId !== input.caseId && o.caseId < input.caseId)
    .filter((o) => o.customerId === input.customerId && o.issueCategory === category)
    .filter((o) => o.accountIds.some((a) => mine.has(a)))
    .filter((o) => Math.abs(hoursBetween(o.receivedAt, input.receivedAt)) <= DEDUP_WINDOW_DAYS * 24)
    .sort((a, b) => (a.caseId < b.caseId ? -1 : 1));
  return matches[0]?.caseId ?? null;
}
