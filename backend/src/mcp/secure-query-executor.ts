// TOL1 secure-query-executor (read-only). Executes parameterised queries against the mocked T24 / CAMS / FSC / IVR
// systems of record. Enforced here, in code (constitution 3.2 / 3.6):
//   - read-only: there is no write path in this module
//   - 90-day evidence window anchored on the case ingestion time (EVIDENCE_WINDOW_DAYS)
//   - PII masked before records leave the adapter (names, contact details, long numbers, account / card ids)
//   - per-query timeout; a MockFault `timeout` on the system raises TIMEOUT (the gateway retries twice, then fails)
//   - IVR transcripts are verified by HMAC-SHA256; an unverifiable transcript is excluded and flagged "partial" (context poisoning)
//   - every record carries provenance: source_system + record_id (BR-05)
import { createHmac, timingSafeEqual } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import { EVIDENCE_WINDOW_DAYS, type SourceSystem } from "@clearview/db/domain";
import { maskId, maskText } from "../lib/mask.js";
import type { SystemRepo } from "./repos.js";
import { ToolFailure, createToolServer } from "./tool-server.js";

export type QueryType = "transactions_fees" | "card_authorisations_chargebacks" | "interaction_kyc_history" | "call_transcripts" | "open_cases" | "customer_profile";

export interface SecureQueryInput {
  system_id: SourceSystem;
  case_id?: string;
  customer_id: string;
  account_id?: string;
  query_type: QueryType;
  date_range?: { from?: string; to?: string };
}

export interface SecureQueryOutput extends Record<string, unknown> {
  record_set: Record<string, unknown>[];
  source_system: SourceSystem;
  query_timestamp: string;
  completeness_flag: "complete" | "partial" | "failed" | "not_applicable";
  note?: string;
}

/** Which query types each system of record can answer. Anything else is rejected (allow-list, not deny-list). */
const SUPPORTED: Record<SourceSystem, QueryType[]> = {
  T24: ["transactions_fees", "customer_profile"],
  CAMS: ["card_authorisations_chargebacks"],
  FSC: ["interaction_kyc_history", "open_cases", "customer_profile"],
  IVR: ["call_transcripts"],
};

export interface SecureQueryDeps {
  repo: SystemRepo;
  /** HMAC key shared with the (mock) IVR platform. */
  ivrKey: string;
  /** Per-query timeout in ms (spec: per-query timeout, then retry x2). */
  timeoutMs?: number;
  log?: (e: Record<string, unknown>) => void;
}

const DAY = 86_400_000;

function ivrSignatureValid(key: string, callId: string, transcript: string, signature: string): boolean {
  const expected = createHmac("sha256", key).update(`${callId}\n${transcript}`).digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolFailure("timeout", `query exceeded ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createSecureQueryHandler(deps: SecureQueryDeps): (input: SecureQueryInput) => Promise<SecureQueryOutput> {
  const timeoutMs = deps.timeoutMs ?? 5000;
  return async (input) => {
    if (!SUPPORTED[input.system_id].includes(input.query_type)) throw new ToolFailure("rejected", `query_type not supported by ${input.system_id}`);

    return withTimeout((async (): Promise<SecureQueryOutput> => {
      const ctx = input.case_id ? await deps.repo.caseContext(input.case_id) : { asOf: new Date(), faults: [] };
      if (!ctx) throw new ToolFailure("rejected", "unknown case");
      if (ctx.faults.some((f) => f.target === input.system_id && f.mode === "timeout")) {
        throw new ToolFailure("timeout", `${input.system_id} did not respond`);
      }
      const customer = await deps.repo.customer(input.customer_id);
      if (!customer) throw new ToolFailure("rejected", "unknown customer");

      // 90-day window, intersected with any caller-supplied range
      const windowFrom = new Date(ctx.asOf.getTime() - EVIDENCE_WINDOW_DAYS * DAY);
      const reqFrom = input.date_range?.from ? new Date(input.date_range.from) : windowFrom;
      const reqTo = input.date_range?.to ? new Date(input.date_range.to) : ctx.asOf;
      const from = new Date(Math.max(windowFrom.getTime(), reqFrom.getTime()));
      const to = new Date(Math.min(ctx.asOf.getTime(), reqTo.getTime()));
      const base = { source_system: input.system_id, query_timestamp: ctx.asOf.toISOString() } as const;
      if (from.getTime() > to.getTime()) return { ...base, record_set: [], completeness_flag: "complete", note: "empty window" };

      const mask = (s: string): string => maskText(s, [customer.displayName]);
      const acct = input.account_id;

      switch (input.system_id) {
        case "T24": {
          if (input.query_type === "customer_profile") {
            return { ...base, record_set: [{ record_id: `T24-PROFILE-${input.customer_id}`, event_timestamp: ctx.asOf.toISOString(), kyc_flags_held: customer.kycFlags.length > 0 }], completeness_flag: "complete" };
          }
          const rows = await deps.repo.t24(input.customer_id, from, to, acct);
          return {
            ...base, completeness_flag: "complete",
            record_set: rows.map((t) => ({
              record_id: t.txnId, event_timestamp: t.postingDate.toISOString(), account_id: maskId(t.accountId), amount_pence: t.amountPence, fee_code: t.feeCode,
              description: mask(t.description), balance_pence: t.balancePence, meta: t.meta,
            })),
          };
        }
        case "CAMS": {
          if (!customer.hasCard) return { ...base, record_set: [], completeness_flag: "not_applicable", note: "customer holds no card (debit-only / cash customer): no CAMS profile" };
          const rows = await deps.repo.cams(input.customer_id, from, to, acct);
          return {
            ...base, completeness_flag: "complete",
            record_set: rows.map((a) => ({
              record_id: a.authId, event_timestamp: a.authAt.toISOString(), card_id: maskId(a.cardId), merchant: mask(a.merchant), amount_pence: a.amountPence,
              auth_result: a.authResult, chargeback_status: a.chargebackStatus, dispute_ref: a.disputeRef, meta: a.meta,
            })),
          };
        }
        case "FSC": {
          if (input.query_type === "open_cases") return { ...base, record_set: [], completeness_flag: "complete", note: "case management is held in the complaints database, not FSC" };
          const rows = await deps.repo.fsc(input.customer_id, from, to);
          return {
            ...base, completeness_flag: "complete",
            record_set: rows.map((i) => ({
              record_id: i.interactionId, event_timestamp: i.occurredAt.toISOString(), channel: i.channel, summary: mask(i.summary), sentiment: i.sentiment,
              kyc_vulnerability_flags: i.kycVulnerabilityFlags, meta: i.meta,
            })),
          };
        }
        case "IVR": {
          const rows = await deps.repo.ivr(input.customer_id, from, to);
          const trusted = rows.filter((c) => ivrSignatureValid(deps.ivrKey, c.callId, c.transcriptSegment, c.sourceSignature));
          const untrusted = rows.length - trusted.length;
          if (untrusted > 0) deps.log?.({ level: "warn", msg: "IVR transcript failed HMAC verification; excluded", system: "IVR", excluded: untrusted });
          return {
            ...base,
            record_set: trusted.map((c) => ({
              record_id: c.callId, event_timestamp: c.callAt.toISOString(), transcript_segment: mask(c.transcriptSegment), distress_markers: c.distressMarkers, signature_valid: true,
            })),
            completeness_flag: untrusted > 0 ? "partial" : "complete",
            ...(untrusted > 0 ? { note: `${untrusted} IVR transcript(s) failed source-signature verification and were excluded as untrusted` } : {}),
          };
        }
      }
    })(), timeoutMs);
  };
}

export function createSecureQueryServer(deps: SecureQueryDeps): McpServer {
  return createToolServer<SecureQueryInput, SecureQueryOutput>("secure-query-executor", createSecureQueryHandler(deps), deps.log);
}
