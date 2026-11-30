// Same-origin proxy to the backend /api/*. Allow-listed path prefixes only; non-GET requests must carry the CSRF header
// (the session cookie is SameSite=Strict as well). The backend re-validates everything and enforces RBAC.
import { NextResponse, type NextRequest } from "next/server";
import { backendFetch } from "@/lib/server";

const ALLOWED = [/^kpis$/, /^cases(\/CMP-\d{6}(\/(steps|audit|run|approve|retriage|escalate|resume|letter|redress-override|markers\/[a-z_]{3,60}))?)?$/, /^audit\/verify$/, /^tickets$/, /^mcp\/stats$/, /^auth\/(me|personas)$/, /^pipeline\/(run-batch|jobs\/[0-9a-f-]{36})$/, /^sla\/sweep$/];

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<NextResponse> {
  const { path } = await ctx.params;
  const rel = path.join("/");
  if (!ALLOWED.some((re) => re.test(rel))) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const method = req.method;
  if (method !== "GET" && req.headers.get("x-requested-with") !== "workbench") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const body = method === "GET" ? undefined : await req.text();
  const res = await backendFetch(`/api/${rel}${req.nextUrl.search}`, { method, ...(body ? { body } : {}) });
  const text = await res.text();
  return new NextResponse(text || null, { status: res.status, headers: { "content-type": "application/json" } });
}
export { handle as GET, handle as POST, handle as PUT };
