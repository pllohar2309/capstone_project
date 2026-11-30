import { NextResponse, type NextRequest } from "next/server";
import { backendFetch, SESSION_COOKIE } from "@/lib/server";

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (req.headers.get("x-requested-with") !== "workbench") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { personaId?: unknown } | null;
  if (!body || typeof body.personaId !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const res = await backendFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ personaId: body.personaId }), token: null });
  if (!res.ok) return NextResponse.json({ error: "unauthorised" }, { status: res.status === 401 ? 401 : 502 });
  const data = (await res.json()) as { token: string; expiresAt: string; user: unknown };
  const out = NextResponse.json({ user: data.user });
  out.cookies.set(SESSION_COOKIE, data.token, {
    httpOnly: true, sameSite: "strict", secure: process.env.COOKIE_SECURE === "true", path: "/", expires: new Date(data.expiresAt),
  });
  return out;
}
