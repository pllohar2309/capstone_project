// Runtime configuration. Everything comes from the environment (never hardcoded); validated once at start-up so a
// misconfigured deployment fails closed instead of running with weak settings.
import { z } from "zod";

const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", "[::]", ""]);

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  BIND_HOST: z.string().default("127.0.0.1"),
  BACKEND_PORT: z.coerce.number().int().min(1024).max(65535).default(4000),
  /** Shared secret between the Next.js server (BFF) and this API: the calling service's identity. */
  BACKEND_API_KEY: z.string().min(32, "BACKEND_API_KEY must be at least 32 characters"),
  /** HS256 key for user session tokens. */
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  IVR_SIGNING_KEY: z.string().min(16),
  LLM_PROVIDER: z.enum(["heuristic"]).default("heuristic"),
  SLA_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(720).default(480),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // names of the offending variables only - never their values
    const bad = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${bad}`);
  }
  const cfg = parsed.data;
  // security rule: never bind to every interface
  if (WILDCARD_HOSTS.has(cfg.BIND_HOST.trim())) throw new Error("Invalid configuration: BIND_HOST must be a specific address (127.0.0.1 or an internal IP), never a wildcard");
  return cfg;
}
