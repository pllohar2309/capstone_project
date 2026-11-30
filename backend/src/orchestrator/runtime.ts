// Runtime wiring: the four MCP tool servers backed by PostgreSQL, connected to the orchestrator over the MCP SDK's in-memory
// transport (same protocol path as HTTP, no sockets; `start:mcp` exposes the same servers over Streamable HTTP).
import type { PrismaClient } from "@clearview/db";
import type { Log } from "../agents/common.js";
import { HeuristicLetterModel } from "../agents/draft/heuristic-model.js";
import { HeuristicEvidenceModel } from "../agents/evidence/heuristic-model.js";
import { HeuristicPolicyModel } from "../agents/policy/heuristic-model.js";
import { HeuristicTriageModel } from "../agents/triage/heuristic-model.js";
import type { Config } from "../config.js";
import { createAuditLoggerServer } from "../mcp/audit-logger.js";
import { createContextBrokerServer } from "../mcp/context-broker.js";
import { PrismaCorpus } from "../mcp/corpus-repo.js";
import { createInProcGateway, type McpGateway } from "../mcp/gateway.js";
import { createNotificationServer } from "../mcp/notification-service.js";
import { PrismaRepo } from "../mcp/repos.js";
import { createSecureQueryServer } from "../mcp/secure-query-executor.js";
import { PrismaAuditStore, PrismaDispatchStore } from "../mcp/stores.js";
import type { Models } from "./pipeline.js";

export interface Runtime {
  gateway: McpGateway;
  models: Models;
  audit: PrismaAuditStore;
  log: Log;
}

export async function createRuntime(db: PrismaClient, cfg: Pick<Config, "IVR_SIGNING_KEY" | "LLM_PROVIDER">, log: Log): Promise<Runtime> {
  void cfg.LLM_PROVIDER; // "heuristic" is the only provider implemented; the interface allows adding one (see agents/prompts)
  const audit = new PrismaAuditStore(db);
  const dispatches = new PrismaDispatchStore(db);
  const fault = (target: string) => async (caseId: string): Promise<string | undefined> =>
    (await db.mockFault.findUnique({ where: { caseId_target: { caseId, target } } }))?.mode;
  const contextDown = fault("CONTEXT");

  const gateway = await createInProcGateway(
    {
      "secure-query-executor": createSecureQueryServer({ repo: new PrismaRepo(db), ivrKey: cfg.IVR_SIGNING_KEY, timeoutMs: 2000, log }),
      "context-broker-hybrid-query": createContextBrokerServer({ corpus: new PrismaCorpus(db), log }),
      "notification-service": createNotificationServer({ store: dispatches, faultMode: fault("NOTIFY"), log }),
      "audit-logger": createAuditLoggerServer({ store: audit, faultMode: fault("AUDIT"), log }),
    },
    {
      inject: async (tool, ctx) => (tool === "context-broker-hybrid-query" && ctx.caseId && (await contextDown(ctx.caseId)) ? "unavailable" : undefined),
      onAttempt: async (e) => {
        try {
          await db.mcpCallLog.create({ data: { caseId: e.caseId ?? null, tool: e.tool, system: e.system ?? null, status: e.status, latencyMs: e.latencyMs, attempt: e.attempt } });
        } catch {
          log({ level: "warn", msg: "mcp call log write failed", tool: e.tool });
        }
      },
    },
  );
  const models: Models = { triage: new HeuristicTriageModel(), evidence: new HeuristicEvidenceModel(), policy: new HeuristicPolicyModel(), letter: new HeuristicLetterModel() };
  return { gateway, models, audit, log };
}
