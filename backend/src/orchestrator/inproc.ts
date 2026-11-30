// Wires the four MCP tool servers in-process over the SDK's in-memory transport. Used by the offline evaluation and tests.
// The mock fault injection (MockFault rows) is applied here: CONTEXT/down at the gateway, AUDIT/NOTIFY inside the tool handlers.
import { buildPrecedents, DISP_RULES } from "@clearview/db/corpus";
import type { FixtureSet } from "@clearview/db/fixtures";
import { Rng } from "@clearview/db/rng";
import { createAuditLoggerServer } from "../mcp/audit-logger.js";
import { createContextBrokerServer } from "../mcp/context-broker.js";
import { FixtureCorpus, type PrecedentNode } from "../mcp/corpus-repo.js";
import { createInProcGateway, type McpGateway } from "../mcp/gateway.js";
import { createNotificationServer } from "../mcp/notification-service.js";
import { FixtureRepo } from "../mcp/repos.js";
import { createSecureQueryServer } from "../mcp/secure-query-executor.js";
import { MemoryAuditStore, MemoryDispatchStore } from "../mcp/stores.js";

export interface InProcStack {
  gateway: McpGateway;
  audit: MemoryAuditStore;
  dispatches: MemoryDispatchStore;
}

export async function createInProcStack(fx: FixtureSet, ivrKey: string, opts: { timeoutMs?: number } = {}): Promise<InProcStack> {
  const faults = new Map(fx.cases.map((c) => [c.caseId, c.faults]));
  const modeOf = (target: string) => async (caseId: string): Promise<string | undefined> => faults.get(caseId)?.find((f) => f.target === target)?.mode;
  const audit = new MemoryAuditStore();
  const dispatches = new MemoryDispatchStore();
  const precedents: PrecedentNode[] = buildPrecedents(new Rng(20260302)).map((p) => ({
    nodeId: p.nodeId, issueCategory: p.issueCategory, outcome: p.outcome, redressBand: p.redressBand, summary: p.summary, ruleIds: p.ruleIds,
  }));
  const gateway = await createInProcGateway(
    {
      "secure-query-executor": createSecureQueryServer({ repo: new FixtureRepo(fx), ivrKey, timeoutMs: opts.timeoutMs ?? 2000 }),
      "context-broker-hybrid-query": createContextBrokerServer({ corpus: new FixtureCorpus(DISP_RULES, precedents) }),
      "notification-service": createNotificationServer({ store: dispatches, faultMode: modeOf("NOTIFY"), now: () => fx.now }),
      "audit-logger": createAuditLoggerServer({ store: audit, faultMode: modeOf("AUDIT") }),
    },
    { retryDelayMs: 1, inject: (tool, ctx) => (tool === "context-broker-hybrid-query" && (faults.get(ctx.caseId ?? "") ?? []).some((f) => f.target === "CONTEXT") ? "unavailable" : undefined) },
  );
  return { gateway, audit, dispatches };
}
