import { NextResponse, type NextRequest } from "next/server";

// Presence check only (UX redirect). The backend verifies the signed token on every call.
export function middleware(req: NextRequest): NextResponse {
  const has = req.cookies.has("cv_session");
  const { pathname } = req.nextUrl;
  if (!has && !pathname.startsWith("/login")) return NextResponse.redirect(new URL("/login", req.url));
  if (has && pathname.startsWith("/login")) return NextResponse.redirect(new URL("/", req.url));
  return NextResponse.next();
}
export const config = { matcher: ["/((?!api/|_next/|favicon.ico).*)"] };
