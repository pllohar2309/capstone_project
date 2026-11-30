// TOL3 notification-service (WRITE). Idempotent customer dispatch and internal alerts.
//   - the idempotency key is unique: a replay returns the original result and NEVER sends a second time (AC-5.4)
//   - the dispatch channel is a mocked provider; nothing leaves the machine
//   - MockFault NOTIFY/fail_always makes the provider fail: the call reports status "failed" (not stored, so a retry is possible)
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import type { DispatchStore } from "./stores.js";
import { createToolServer } from "./tool-server.js";

export interface NotifyInput {
  case_id: string;
  recipient: string;
  channel: "email" | "sms" | "letter" | "internal_alert";
  document_ref: string;
  template_id: string;
  priority: "P1" | "P2" | "P3";
  idempotency_key: string;
  alert_reasons?: string[];
}
export interface NotifyOutput extends Record<string, unknown> {
  dispatch_id: string;
  status: "dispatched" | "failed";
  dispatched_at: string;
  idempotent_replay: boolean;
}

export interface NotificationDeps {
  store: DispatchStore;
  faultMode?: (caseId: string) => Promise<string | undefined>;
  now?: () => Date;
  log?: (e: Record<string, unknown>) => void;
}

export function createNotifyHandler(deps: NotificationDeps): (input: NotifyInput) => Promise<NotifyOutput> {
  const now = deps.now ?? (() => new Date());
  return async (input) => {
    const prior = await deps.store.findByKey(input.idempotency_key);
    if (prior) return { dispatch_id: prior.dispatchId, status: prior.status, dispatched_at: prior.dispatchedAt.toISOString(), idempotent_replay: true };

    const at = now();
    if ((await deps.faultMode?.(input.case_id)) === "fail_always" && input.channel !== "internal_alert") {
      deps.log?.({ level: "warn", msg: "notification provider failed", case_id: input.case_id, channel: input.channel });
      return { dispatch_id: `DSP-FAILED-${randomUUID().slice(0, 8)}`, status: "failed", dispatched_at: at.toISOString(), idempotent_replay: false };
    }
    const newId = `DSP-${randomUUID().slice(0, 12).toUpperCase()}`;
    const rec = await deps.store.create({
      dispatchId: newId, caseId: input.case_id, idempotencyKey: input.idempotency_key, channel: input.channel, recipient: input.recipient,
      templateId: input.template_id, documentRef: input.document_ref, priority: input.priority, kind: input.channel === "internal_alert" ? "internal_alert" : "letter", status: "dispatched", dispatchedAt: at,
    });
    // a concurrent identical request may have created the row first
    const replay = rec.dispatchId !== newId;
    deps.log?.({ level: "info", msg: "notification dispatched", case_id: input.case_id, channel: input.channel, template: input.template_id });
    return { dispatch_id: rec.dispatchId, status: rec.status, dispatched_at: rec.dispatchedAt.toISOString(), idempotent_replay: replay };
  };
}

export function createNotificationServer(deps: NotificationDeps): McpServer {
  return createToolServer<NotifyInput, NotifyOutput>("notification-service", createNotifyHandler(deps), deps.log);
}
