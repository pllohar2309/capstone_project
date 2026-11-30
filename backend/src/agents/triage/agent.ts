// AGN1 Triage Agent - ATS1..ATS7.
//   ATS1 ingest & validate (ENG1)      ATS2 sanitise & de-duplicate (ENG1)   ATS3 intent & category (model)
//   ATS4 sentiment + channel weight    ATS5 vulnerability markers (model + lexicon floor, AMBER)
//   ATS6 SLA tier (ENG1)               ATS7 routing (ENG1)
// Hard-stop-relevant facts (markers, legal threat, SLA, routing, duplicate) are decided by code. A model can only add
// signal; it can never remove a marker, clear a flag or change a tier.
import {
  CATEGORY_CONFIDENCE_FLOOR, MARKER_CATEGORY, hoursBetween, type IssueCategory, type MarkerId, type StepId,
} from "@clearview/db/domain";
import { validate, isValid } from "../../lib/schemas.js";
import { detectLegalThreat, isLikelyNonEnglish, sanitiseComplaint } from "./guards.js";
import { HeuristicTriageModel, lexiconMarkers } from "./heuristic-model.js";
import { assignSla, findDuplicate, routeCase, weightSentiment } from "./rules.js";
import type {
  IntentOutput, OpenCaseRef, SentimentOutput, StepResult, TriageHandshake, TriageInput, TriageModel, TriageOutput, TriageResult,
  VulnerabilityFlag, VulnerabilityOutput,
} from "./types.js";

export interface TriageDeps {
  model: TriageModel;
  /** Other cases of the same customer (ATS2 duplicate check). */
  openCases: OpenCaseRef[];
  /** Structured, PII-free logger. */
  log?: (event: Record<string, unknown>) => void;
}

const fallbackModel = new HeuristicTriageModel();
const now = (): number => performance.now();
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Runs a model call; on provider error or contract violation falls back to the deterministic heuristic provider. */
async function resilient<T>(
  label: string, def: string, deps: TriageDeps, call: (m: TriageModel) => Promise<T>,
): Promise<{ value: T; usedFallback: boolean }> {
  try {
    const value = await call(deps.model);
    validate("agn1-triage", def, value);
    return { value, usedFallback: false };
  } catch (e) {
    deps.log?.({ level: "warn", msg: "triage model failed contract; using heuristic fallback", step: label, provider: deps.model.name, error: e instanceof Error ? e.name : "unknown" });
    return { value: await call(fallbackModel), usedFallback: true };
  }
}

export async function runTriage(input: TriageInput, deps: TriageDeps): Promise<TriageResult> {
  const steps: StepResult[] = [];
  const step = (stepId: StepId, started: number, r: Omit<StepResult, "stepId" | "latencyMs">): void => {
    steps.push({ stepId, latencyMs: Math.max(1, Math.round(now() - started)), ...r });
  };

  // ---- ATS1: ingest & validate against the Input contract (fails closed with SchemaViolation) -------------------
  let t = now();
  validate("agn1-triage", "Input", {
    case_id: input.caseId,
    raw_complaint_text: input.rawComplaintText,
    channel: input.channel,
    customer_id: input.customerId,
    received_at: input.receivedAt.toISOString(),
    ...(input.reviewerHint ? { reviewer_hint: { ...(input.reviewerHint.issueCategory ? { issue_category: input.reviewerHint.issueCategory } : {}), ...(input.reviewerHint.note ? { note: input.reviewerHint.note } : {}) } } : {}),
  });
  step("ATS1", t, { status: "completed", confidence: 1, summary: `Ingested via ${input.channel}`, decision: { channel: input.channel, text_length: input.rawComplaintText.length, retriage: !!input.reviewerHint } });

  // ---- ATS2: sanitise untrusted text (prompt-injection defence); duplicate check follows once the category is known
  t = now();
  const clean = sanitiseComplaint(input.rawComplaintText);
  const nonEnglish = isLikelyNonEnglish(clean.clean);
  const hoursToDeadline = hoursBetween(input.asOf, input.fcaDeadlineAt);

  // ---- ATS3: intent & category --------------------------------------------------------------------------------
  const t3 = now();
  let category: IssueCategory | null = null;
  let secondary: IssueCategory | null = null;
  let categoryConfidence = 0;
  let intentFallback = false;
  if (input.reviewerHint?.issueCategory) {
    category = input.reviewerHint.issueCategory;
    categoryConfidence = 1;
  } else if (!nonEnglish && clean.clean.length >= 10) {
    const { value, usedFallback } = await resilient<IntentOutput>("ATS3", "LlmIntentOutput", deps, (m) => m.classifyIntent(clean.clean));
    intentFallback = usedFallback;
    categoryConfidence = round2(value.confidence);
    if (categoryConfidence >= CATEGORY_CONFIDENCE_FLOOR) {
      category = value.issue_category;
      secondary = value.secondary_category && value.secondary_category !== value.issue_category ? value.secondary_category : null;
    }
  }
  const manual = category === null;
  step("ATS3", t3, {
    status: manual ? "paused" : "completed",
    confidence: categoryConfidence,
    summary: manual ? (nonEnglish ? "Non-English complaint: manual categorisation required" : "Low category confidence: manual categorisation required") : `Category ${category}${secondary ? ` (secondary ${secondary})` : ""}`,
    decision: { issue_category: category, secondary_category: secondary, category_confidence: categoryConfidence, non_english: nonEnglish, provider: deps.model.name, fallback_used: intentFallback },
  });

  // ---- ATS2 (cont.): duplicate check, reported under ATS2 ------------------------------------------------------
  const duplicateOf = findDuplicate(input, category, deps.openCases);
  step("ATS2", t, {
    status: "completed", confidence: 1,
    summary: duplicateOf ? `Duplicate of ${duplicateOf}` : clean.suspected ? `Injection suspected: ${clean.removedSentences} instruction-like sentence(s) removed` : "Validated; no duplicate",
    decision: { injection_suspected: clean.suspected, removed_sentences: clean.removedSentences, duplicate_of: duplicateOf },
  });

  // ---- ATS4: sentiment + channel weighting -------------------------------------------------------------------
  t = now();
  const legalThreat = detectLegalThreat(clean.clean);
  const sent = await resilient<SentimentOutput>("ATS4", "LlmSentimentOutput", deps, (m) => m.scoreSentiment(clean.clean));
  const sentiment = weightSentiment(sent.value.raw_score, input.channel, legalThreat);
  step("ATS4", t, {
    status: "completed", confidence: round2(sent.value.confidence),
    summary: `Sentiment ${sentiment}/100 (raw ${sent.value.raw_score}, channel ${input.channel}${legalThreat ? ", legal threat" : ""})`,
    decision: { raw_score: sent.value.raw_score, channel: input.channel, sentiment_score: sentiment, legal_threat: legalThreat, signals: sent.value.signals ?? [], provider: deps.model.name, fallback_used: sent.usedFallback },
  });

  // ---- ATS5: vulnerability markers (recall-biased; never dropped, BR-01) ----------------------------------------
  t = now();
  const modelMarkers = await resilient<VulnerabilityOutput>("ATS5", "LlmVulnerabilityOutput", deps, (m) => m.detectMarkers(clean.clean));
  const byId = new Map<MarkerId, VulnerabilityFlag>();
  const add = (f: VulnerabilityFlag): void => {
    const prior = byId.get(f.marker_id);
    if (!prior || f.detection_confidence > prior.detection_confidence || (f.source === "kyc" && prior.source !== "kyc")) {
      byId.set(f.marker_id, f);
    }
  };
  // union of: model markers + deterministic lexicon floor (so a weak model cannot reduce recall) + standing KYC flags
  for (const m of [...modelMarkers.value.markers, ...lexiconMarkers(clean.clean)]) {
    add({
      marker_id: m.marker_id, category: MARKER_CATEGORY[m.marker_id], detection_confidence: round2(m.detection_confidence), reviewer_status: "pending", source: "narrative",
      ...(m.evidence_span ? { evidence_span: m.evidence_span.slice(0, 300) } : {}), ...(m.borderline ? { borderline: true } : {}),
    });
  }
  for (const k of input.kycFlags) add({ marker_id: k, category: MARKER_CATEGORY[k], detection_confidence: 1, reviewer_status: "pending", source: "kyc" });
  const flags = [...byId.values()].sort((a, b) => (a.marker_id < b.marker_id ? -1 : 1));
  const mandatoryPause = flags.length > 0; // BR-01: any marker, even borderline, flags-and-pauses
  step("ATS5", t, {
    status: mandatoryPause ? "paused" : "completed",
    confidence: flags.length ? Math.max(...flags.map((f) => f.detection_confidence)) : 0.95,
    summary: mandatoryPause ? `${flags.length} vulnerability marker(s) flagged: mandatory human review` : "No vulnerability markers detected",
    decision: { markers: flags.map((f) => ({ marker_id: f.marker_id, detection_confidence: f.detection_confidence, source: f.source, borderline: !!f.borderline })), provider: deps.model.name, fallback_used: modelMarkers.usedFallback },
    hardStops: { vulnerable_marker: mandatoryPause },
  });

  // ---- ATS6: SLA tier (ENG1) ------------------------------------------------------------------------------------
  t = now();
  const sla = assignSla({ vulnerable: mandatoryPause, legalThreat, hoursToDeadline, sentiment, category });
  step("ATS6", t, {
    status: "completed", confidence: 1, summary: `SLA ${sla.tier} (${sla.reasons.join(", ")})`,
    decision: { sla_tier: sla.tier, reasons: sla.reasons, hours_to_deadline: round2(hoursToDeadline) },
    hardStops: { legal_or_deadline: legalThreat || hoursToDeadline < 48 },
  });

  // ---- ATS7: routing (ENG1) ---------------------------------------------------------------------------------------
  t = now();
  const routing = routeCase(category);
  step("ATS7", t, { status: "completed", confidence: 1, summary: `Routed to ${routing}`, decision: { routing_decision: routing } });

  // ---- assemble + validate the contract -----------------------------------------------------------------------------
  const handshake: TriageHandshake | null =
    category && !duplicateOf
      ? {
          case_id: input.caseId, customer_id: input.customerId, issue_category: category, sla_tier: sla.tier, sentiment_score: sentiment,
          vulnerability_flags: flags, account_ids: input.accountIds, mandatory_pause: mandatoryPause, legal_threat: legalThreat, category_confidence: categoryConfidence,
        }
      : null;
  const status: TriageOutput["status"] = duplicateOf ? "duplicate" : manual ? "manual_categorisation_required" : "triaged";
  const output: TriageOutput = {
    status,
    case_record: {
      case_id: input.caseId, customer_id: input.customerId, channel: input.channel, raw_complaint_text: input.rawComplaintText, issue_category: category,
      sla_tier: sla.tier, sentiment_score: sentiment, vulnerability_flags: flags, routing_decision: routing, case_state: status === "triaged" ? "triaged" : "intake",
    },
    issue_category: category, secondary_category: secondary, category_confidence: categoryConfidence, sentiment_score: sentiment, vulnerability_flags: flags,
    sla_tier: sla.tier, routing_decision: routing, mandatory_pause: mandatoryPause, legal_threat: legalThreat, injection_suspected: clean.suspected,
    duplicate_of: duplicateOf, triage_handshake: handshake,
  };
  validate("agn1-triage", "Output", output);
  if (handshake && !isValid("agn1-triage", "TriageHandshake", handshake)) validate("agn1-triage", "TriageHandshake", handshake);
  steps.sort((a, b) => Number(a.stepId.slice(3)) - Number(b.stepId.slice(3)));
  deps.log?.({ level: "info", msg: "triage complete", case_id: input.caseId, status, sla_tier: sla.tier, category, markers: flags.length, latency_ms: steps.reduce((s, x) => s + x.latencyMs, 0) });
  return { output, steps };
}
