import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/server";

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (req.headers.get("x-requested-with") !== "workbench") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const out = NextResponse.json({ ok: true });
  out.cookies.delete(SESSION_COOKIE);
  return out;
}
