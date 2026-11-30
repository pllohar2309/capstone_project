"use client";
// Browser-side API helper: always the same-origin BFF, never the backend directly.
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: Record<string, unknown>) {
    super(code);
  }
}

export async function api<T>(path: string, init: { method?: "GET" | "POST" | "PUT"; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/bff/${path}`, {
    method: init.method ?? "GET",
    headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), "x-requested-with": "workbench" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    cache: "no-store",
  });
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) window.location.href = "/login";
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? "error"), data.detail as Record<string, unknown> | undefined);
  return data as T;
}

export const gbp = (pence: number | null | undefined): string => (pence == null ? "-" : `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const label = (s: string | null | undefined): string => (s ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "-");

const MESSAGES: Record<string, string> = {
  markers_pending: "Approval is blocked: vulnerability markers are still pending review.",
  clauses_missing: "Approval is blocked: the letter is missing mandatory regulatory clauses.",
  role_not_permitted: "Your role is not permitted to perform this action on this case.",
  invalid_state: "This case is not awaiting review.",
  no_open_ticket: "There is no open review ticket for this case.",
  audit_unavailable: "The audit trail is unavailable, so nothing was changed. Try again shortly.",
  case_busy: "The case is being processed. Try again in a moment.",
  invalid_request: "Some fields are invalid.",
  rate_limited: "Too many requests. Please slow down.",
  unauthorised: "Your session has expired.",
};
export const errorText = (e: unknown): string => (e instanceof ApiError ? (MESSAGES[e.code] ?? "The request could not be completed.") : "The request could not be completed.");
