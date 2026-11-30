// REST API for the Monitoring Workbench (Fastify 5). Security posture (security.md):
//   - binds to BIND_HOST (never a wildcard), helmet headers, rate limiting, body-size limit, strict server-side validation (zod)
//   - two credentials on every /api call: the service API key (the Next.js server's identity) AND a signed user session (role)
//   - RBAC and the approval matrix are enforced here, never in the browser
//   - errors to clients are generic ({ error: code }); details go to the structured server log only
import { timingSafeEqual } from "node:crypto";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma, type PrismaClient } from "@clearview/db";
import { CASE_STATES, CHANNELS, ISSUE_CATEGORIES, SLA_TIERS } from "@clearview/db/domain";
import { loadConfig, type Config } from "./config.js";
import { OPERATE_ROLES, PERSONAS, personaById, ROLE_CEILING_PENCE } from "./auth/rbac.js";
import { signSession, verifySession, type Session } from "./auth/session.js";
import { createLogger } from "./lib/log.js";
import { CaseService, ServiceError } from "./orchestrator/case-service.js";
import { Queries } from "./orchestrator/queries.js";
import { createRuntime, type Runtime } from "./orchestrator/runtime.js";

declare module "fastify" {
  interface FastifyRequest {
    session?: Session;
  }
}

const caseId = z.string().regex(/^CMP-\d{6}$/);
const bool = z.enum(["true", "false"]).transform((v) => v === "true");

const listQuery = z.object({
  status: z.enum(CASE_STATES).optional(),
  priority: z.enum(SLA_TIERS).optional(),
  channel: z.enum(CHANNELS).optional(),
  category: z.enum(ISSUE_CATEGORIES).optional(),
  vulnerable: bool.optional(),
  sentiment: z.enum(["negative", "neutral", "positive"]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(["case_id", "deadline", "sentiment", "redress", "priority"]).default("case_id"),
  dir: z.enum(["asc", "desc"]).default("asc"),
});

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export interface AppDeps {
  cfg: Config;
  db: PrismaClient;
  runtime: Runtime;
  clock?: () => Date;
}

export async function buildApp(deps: AppDeps): Promise<{ app: FastifyInstance; service: CaseService }> {
  const { cfg, db, runtime } = deps;
  const log = runtime.log;
  const service = new CaseService(db, runtime, log, deps.clock);
  const q = new Queries(db, deps.clock);

  const app = Fastify({ logger: false, bodyLimit: 256 * 1024, trustProxy: false });
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, hsts: false });
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute" });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ServiceError) {
      void reply.code(err.status).send({ error: err.code, ...(err.detail ? { detail: err.detail } : {}) });
      return;
    }
    if (err instanceof z.ZodError) {
      void reply.code(400).send({ error: "invalid_request", fields: err.issues.map((i) => i.path.join(".")) });
      return;
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      void reply.code(status).send({ error: status === 429 ? "rate_limited" : "bad_request" });
      return;
    }
    log({ level: "error", msg: "unhandled error", route: req.routeOptions.url ?? "unknown", error: err instanceof Error ? err.name : "unknown" });
    void reply.code(500).send({ error: "internal_error" });
  });
  app.setNotFoundHandler((_req, reply) => { void reply.code(404).send({ error: "not_found" }); });

  // ---- authentication: service key on every /api route, user session on all but login ------------------------------------------
  const PUBLIC = new Set(["/api/auth/login", "/api/auth/personas"]);
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0] ?? "";
    if (!url.startsWith("/api/")) return;
    const key = req.headers["x-api-key"];
    if (typeof key !== "string" || !safeEqual(key, cfg.BACKEND_API_KEY)) {
      log({ level: "warn", msg: "rejected request: bad service credential", route: url });
      return reply.code(401).send({ error: "unauthorised" });
    }
    if (PUBLIC.has(url)) return;
    const auth = req.headers.authorization;
    const session = typeof auth === "string" && auth.startsWith("Bearer ") ? await verifySession(auth.slice(7), cfg.SESSION_SECRET) : null;
    if (!session) return reply.code(401).send({ error: "unauthorised" });
    req.session = session;
  });
  const me = (req: FastifyRequest): Session => {
    if (!req.session) throw new ServiceError(401, "unauthorised");
    return req.session;
  };
  const requireOps = (req: FastifyRequest): Session => {
    const s = me(req);
    if (!OPERATE_ROLES.includes(s.role)) throw new ServiceError(403, "role_not_permitted");
    return s;
  };

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/api/health/ready", async (_req, reply: FastifyReply) => {
    try {
      await db.$queryRaw`SELECT 1`;
      return { status: "ready" };
    } catch {
      return reply.code(503).send({ error: "not_ready" });
    }
  });

  // ---- auth (development persona login; OIDC / SAML is deferred - see spec section 5) -------------------------------------------
  app.get("/api/auth/personas", async () => ({ personas: PERSONAS.map((p) => ({ id: p.id, name: p.name, role: p.role, ceilingPence: ROLE_CEILING_PENCE[p.role] > 1e12 ? null : ROLE_CEILING_PENCE[p.role] })) }));
  app.post("/api/auth/login", async (req) => {
    const { personaId } = z.object({ personaId: z.string().max(60) }).parse(req.body);
    const p = personaById(personaId);
    if (!p) throw new ServiceError(401, "unauthorised");
    const { token, expiresAt } = await signSession({ userId: p.id, name: p.name, role: p.role }, cfg.SESSION_SECRET, cfg.SESSION_TTL_MINUTES);
    log({ level: "info", msg: "login", user_id: p.id, role: p.role });
    return { token, expiresAt: expiresAt.toISOString(), user: { id: p.id, name: p.name, role: p.role } };
  });
  app.get("/api/auth/me", async (req) => ({ user: me(req) }));

  // ---- read models --------------------------------------------------------------------------------------------------------------
  app.get("/api/kpis", async (req) => { me(req); return q.kpis(); });
  app.get("/api/cases", async (req) => { me(req); return q.list(listQuery.parse(req.query)); });
  app.get("/api/cases/:id", async (req) => {
    me(req);
    const { id } = z.object({ id: caseId }).parse(req.params);
    const d = await q.detail(id);
    if (!d) throw new ServiceError(404, "not_found");
    return d;
  });
  app.get("/api/cases/:id/steps", async (req) => { me(req); return q.steps(z.object({ id: caseId }).parse(req.params).id); });
  app.get("/api/cases/:id/audit", async (req) => { me(req); return { records: await q.audit(z.object({ id: caseId }).parse(req.params).id) }; });
  app.get("/api/audit/verify", async (req) => { me(req); return q.verifyAudit(); });
  app.get("/api/tickets", async (req) => { me(req); return { tickets: await q.tickets(z.enum(["open", "breached", "all"]).default("open").parse((req.query as { status?: string }).status)) }; });
  app.get("/api/mcp/stats", async (req) => { me(req); return { stats: await q.mcpStats() }; });

  // ---- pipeline control (operations roles) --------------------------------------------------------------------------------------
  app.post("/api/cases", async (req, reply) => {
    const s = me(req);
    const b = z.object({ customerId: z.string().regex(/^CUST-\d{5}$/), channel: z.enum(CHANNELS), text: z.string().trim().min(10).max(5000) }).parse(req.body);
    const out = await service.intake(b, s);
    return reply.code(201).send(out);
  });
  app.post("/api/pipeline/run-batch", async (req, reply) => {
    requireOps(req);
    const b = z.object({ caseIds: z.array(caseId).min(1).max(500).optional() }).parse(req.body ?? {});
    return reply.code(202).send(service.startBatch(b.caseIds));
  });
  app.get("/api/pipeline/jobs/:id", async (req) => {
    me(req);
    const j = service.getJob(z.object({ id: z.string().uuid() }).parse(req.params).id);
    if (!j) throw new ServiceError(404, "not_found");
    return j;
  });
  app.post("/api/cases/:id/run", async (req) => {
    requireOps(req);
    return service.runCase(z.object({ id: caseId }).parse(req.params).id);
  });
  app.post("/api/sla/sweep", async (req) => { requireOps(req); return { breached: await service.sweepSla() }; });

  // ---- Human Validation Panel actions ---------------------------------------------------------------------------------------------
  app.post("/api/cases/:id/markers/:markerId", async (req) => {
    const { id, markerId } = z.object({ id: caseId, markerId: z.string().regex(/^[a-z_]{3,60}$/) }).parse(req.params);
    const b = z.object({ status: z.enum(["confirmed", "rejected", "modified"]), note: z.string().trim().max(500).optional() }).parse(req.body);
    return service.reviewMarker(id, markerId, me(req), b);
  });
  app.put("/api/cases/:id/letter", async (req) => {
    const { id } = z.object({ id: caseId }).parse(req.params);
    const b = z.object({ html: z.string().min(1).max(20_000) }).parse(req.body);
    return service.editLetter(id, me(req), b.html);
  });
  app.post("/api/cases/:id/redress-override", async (req) => {
    const { id } = z.object({ id: caseId }).parse(req.params);
    const b = z.object({ amountPence: z.number().int().min(0).max(10_000_000), justification: z.string().trim().min(15, "justification required").max(1000) }).parse(req.body);
    return service.overrideRedress(id, me(req), b);
  });
  app.post("/api/cases/:id/approve", async (req) => service.approve(z.object({ id: caseId }).parse(req.params).id, me(req)));
  app.post("/api/cases/:id/retriage", async (req) => {
    const { id } = z.object({ id: caseId }).parse(req.params);
    const b = z.object({ issueCategory: z.enum(ISSUE_CATEGORIES).optional(), note: z.string().trim().min(5).max(500) }).parse(req.body);
    return service.retriage(id, me(req), b);
  });
  app.post("/api/cases/:id/escalate", async (req) => {
    const { id } = z.object({ id: caseId }).parse(req.params);
    const b = z.object({ reason: z.string().trim().min(5).max(500) }).parse(req.body);
    return service.escalate(id, me(req), b.reason);
  });
  app.post("/api/cases/:id/resume", async (req) => service.resume(z.object({ id: caseId }).parse(req.params).id, me(req)));

  return { app, service };
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = createLogger(cfg.LOG_LEVEL);
  const db = getPrisma(cfg.DATABASE_URL);
  const runtime = await createRuntime(db, cfg, log);
  const { app, service } = await buildApp({ cfg, db, runtime });

  const timer = setInterval(() => { service.sweepSla().catch(() => log({ level: "error", msg: "sla sweep failed" })); }, cfg.SLA_SWEEP_INTERVAL_SECONDS * 1000);
  timer.unref();
  const shutdown = async (): Promise<void> => {
    clearInterval(timer);
    await app.close();
    await runtime.gateway.close();
    await db.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  await app.listen({ host: cfg.BIND_HOST, port: cfg.BACKEND_PORT });
  log({ level: "info", msg: "backend listening", host: cfg.BIND_HOST, port: cfg.BACKEND_PORT });
}

const invokedDirectly = /[\\/]server\.(ts|js)$/.test(process.argv[1] ?? "");
if (invokedDirectly) {
  main().catch((e) => {
    process.stderr.write(`${JSON.stringify({ level: "error", msg: "startup failed", error: e instanceof Error ? e.message : "unknown" })}\n`);
    process.exit(1);
  });
}
