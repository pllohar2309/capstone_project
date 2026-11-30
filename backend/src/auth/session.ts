// User session tokens (HS256 JWT) issued by the dev persona login. Production replaces the login with OIDC / SAML (deferred);
// the verification side (claims -> role) stays the same.
import { SignJWT, jwtVerify } from "jose";
import { ROLES, type Role } from "@clearview/db/domain";

const ISSUER = "clearview-complaints";
const AUDIENCE = "clearview-workbench";

export interface Session {
  userId: string;
  name: string;
  role: Role;
}

const keyOf = (secret: string): Uint8Array => new TextEncoder().encode(secret);

export async function signSession(s: Session, secret: string, ttlMinutes: number): Promise<{ token: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  const token = await new SignJWT({ name: s.name, role: s.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(s.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(keyOf(secret));
  return { token, expiresAt };
}

/** Returns null for any invalid, expired or tampered token (callers answer 401 without saying why). */
export async function verifySession(token: string, secret: string): Promise<Session | null> {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    const role = payload.role as Role;
    if (!payload.sub || !ROLES.includes(role)) return null;
    return { userId: payload.sub, name: String(payload.name ?? payload.sub), role };
  } catch {
    return null;
  }
}
