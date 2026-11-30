// MCP gateway: the only way agents reach tools (TOL1-TOL4). Wraps an MCP client per tool, adds a bounded retry on timeout,
// per-call latency capture and a structured, PII-free call record that is persisted to McpCallLog and the audit trail.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpServer } from "@modelcontextprotocol/server";
import type { ToolName } from "./tool-specs.js";

export interface ToolCallRecord {
  tool: ToolName;
  system?: string;
  status: "ok" | "error" | "timeout";
  latencyMs: number;
  attempts: number;
}

export type ToolErrorKind = "timeout" | "invalid" | "unavailable" | "tool_error";

export interface CallResult<T> {
  ok: boolean;
  data?: T;
  error?: ToolErrorKind;
  /** Server-side only. Never returned to API clients (constitution 3.4). */
  detail?: string;
  record: ToolCallRecord;
}

export interface CallContext {
  caseId?: string;
  /** Source system label for TOL1 (T24 / CAMS / FSC / IVR). */
  system?: string;
  /** Pipeline step making the call (used by the fault injector and audit). */
  stepId?: string;
}

export interface AttemptEvent {
  caseId?: string;
  tool: ToolName;
  system?: string;
  status: "ok" | "error" | "timeout";
  latencyMs: number;
  attempt: number;
}

export interface GatewayOptions {
  /** Attempts per call (initial + retries on timeout). Spec: retry x2 => 3. */
  maxAttempts?: number;
  retryDelayMs?: number;
  /** Persists one McpCallLog row per attempt. */
  onAttempt?: (e: AttemptEvent) => void | Promise<void>;
  /** Chaos / fault-injection hook (mock outages). Returns an error kind to simulate the tool being unreachable. Never set in production. */
  inject?: (tool: ToolName, ctx: CallContext) => ToolErrorKind | undefined | Promise<ToolErrorKind | undefined>;
}

interface ToolClient {
  callTool(req: { name: string; arguments: Record<string, unknown> }): Promise<{ isError?: boolean; structuredContent?: unknown; content?: unknown[] }>;
  close(): Promise<void>;
}

export class McpGateway {
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;

  constructor(private readonly clients: Partial<Record<ToolName, ToolClient>>, private readonly opts: GatewayOptions = {}) {
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.retryDelayMs = opts.retryDelayMs ?? 40;
  }

  async call<T>(tool: ToolName, args: Record<string, unknown>, ctx: CallContext = {}): Promise<CallResult<T>> {
    const client = this.clients[tool];
    const started = performance.now();
    const rec = (status: ToolCallRecord["status"], attempts: number): ToolCallRecord => ({
      tool, status, attempts, latencyMs: Math.max(1, Math.round(performance.now() - started)), ...(ctx.system ? { system: ctx.system } : {}),
    });
    if (!client) return { ok: false, error: "unavailable", record: rec("error", 0) };

    const emit = async (status: AttemptEvent["status"], t0: number, attempt: number): Promise<void> => {
      await this.opts.onAttempt?.({
        ...(ctx.caseId ? { caseId: ctx.caseId } : {}), tool, ...(ctx.system ? { system: ctx.system } : {}), status, latencyMs: Math.max(1, Math.round(performance.now() - t0)), attempt,
      });
    };

    const injected = await this.opts.inject?.(tool, ctx);
    if (injected) {
      await emit(injected === "timeout" ? "timeout" : "error", started, 1);
      return { ok: false, error: injected, detail: "simulated outage", record: rec(injected === "timeout" ? "timeout" : "error", 1) };
    }

    let last: { error: ToolErrorKind; detail: string } = { error: "tool_error", detail: "" };
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      const t0 = performance.now();
      try {
        const res = await client.callTool({ name: tool, arguments: args });
        const text = (res.content?.[0] as { text?: string } | undefined)?.text ?? "";
        if (!res.isError && res.structuredContent !== undefined) {
          await emit("ok", t0, attempt);
          return { ok: true, data: res.structuredContent as T, record: rec("ok", attempt) };
        }
        last = text.startsWith("TIMEOUT")
          ? { error: "timeout", detail: text }
          : text.startsWith("UNAVAILABLE")
            ? { error: "unavailable", detail: text }
            : /validation error/i.test(text)
              ? { error: "invalid", detail: text }
              : { error: "tool_error", detail: text };
      } catch (e) {
        last = { error: "unavailable", detail: e instanceof Error ? e.message : "unknown" };
      }
      await emit(last.error === "timeout" ? "timeout" : "error", t0, attempt);
      if (last.error !== "timeout" || attempt === this.maxAttempts) {
        return { ok: false, error: last.error, detail: last.detail, record: rec(last.error === "timeout" ? "timeout" : "error", attempt) };
      }
      await new Promise((r) => setTimeout(r, this.retryDelayMs * attempt));
    }
    return { ok: false, error: last.error, detail: last.detail, record: rec("error", this.maxAttempts) };
  }

  async close(): Promise<void> {
    await Promise.allSettled(Object.values(this.clients).map((c) => c?.close()));
  }
}

/** Connects each MCP server to its own client over the SDK's in-memory transport (same protocol path as HTTP, no sockets). */
export async function createInProcGateway(servers: Partial<Record<ToolName, McpServer>>, opts: GatewayOptions = {}): Promise<McpGateway> {
  const clients: Partial<Record<ToolName, ToolClient>> = {};
  for (const [name, server] of Object.entries(servers) as [ToolName, McpServer][]) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: `clearview-gateway-${name}`, version: "1.0.0" });
    await client.connect(clientTransport);
    clients[name] = client as unknown as ToolClient;
  }
  return new McpGateway(clients, opts);
}
