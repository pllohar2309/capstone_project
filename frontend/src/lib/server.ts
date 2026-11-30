// Server-only. The service API key, backend URL and the user's session token never reach the browser:
// the browser talks to /api/bff/* (same origin), which attaches both credentials from server-side config and an httpOnly cookie.
import { cookies } from "next/headers";

export const SESSION_COOKIE = "cv_session";
const backend = (): string => process.env.BACKEND_URL ?? "http://127.0.0.1:4000";

export async function backendFetch(path: string, init: { method?: string; body?: string; token?: string | null } = {}): Promise<Response> {
  const key = process.env.BACKEND_API_KEY;
  if (!key) return new Response(JSON.stringify({ error: "server_misconfigured" }), { status: 500 });
  const token = init.token === undefined ? (await cookies()).get(SESSION_COOKIE)?.value : init.token;
  try {
    return await fetch(`${backend()}${path}`, {
      method: init.method ?? "GET",
      headers: { "x-api-key": key, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}) },
      ...(init.body ? { body: init.body } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return new Response(JSON.stringify({ error: "backend_unavailable" }), { status: 502 });
  }
}

export async function backendJson<T>(path: string): Promise<T | null> {
  const res = await backendFetch(path);
  return res.ok ? ((await res.json()) as T) : null;
}
