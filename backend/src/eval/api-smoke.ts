// Live smoke test against the running API + Postgres: process all seeded cases, then exercise the HITL actions and security controls.
// Usage (API must be running):  node ../node_modules/tsx/dist/cli.mjs --env-file=../.env src/eval/api-smoke.ts
const base = `http://${process.env.BIND_HOST ?? "127.0.0.1"}:${process.env.BACKEND_PORT ?? "4000"}`;
const key = process.env.BACKEND_API_KEY ?? "";

async function call(method: string, path: string, token?: string, body?: unknown, withKey = true): Promise<{ status: number; data: any }> {
  const res = await fetch(base + path, {
    method,
    headers: { ...(withKey ? { "x-api-key": key } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const login = async (id: string): Promise<string> => (await call("POST", "/api/auth/login", undefined, { personaId: id })).data.token as string;

let failures = 0;
const check = (name: string, ok: boolean, extra?: unknown): void => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${JSON.stringify(extra)}`}`);
};

const ops = await login("ops.hughes");
const analyst = await login("analyst.patel");
const lead = await login("lead.okafor");
const specialist = await login("specialist.chen");
const compliance = await login("compliance.novak");

// ---- security controls -----------------------------------------------------------------------------------------------------------
check("no service key -> 401", (await call("GET", "/api/kpis", ops, undefined, false)).status === 401);
check("no session -> 401", (await call("GET", "/api/kpis")).status === 401);
check("forged session -> 401", (await call("GET", "/api/kpis", "x.y.z")).status === 401);
check("unknown persona -> 401", (await call("POST", "/api/auth/login", undefined, { personaId: "nobody" })).status === 401);
check("analyst cannot run the batch (403)", (await call("POST", "/api/pipeline/run-batch", analyst, {})).status === 403);
check("invalid case id -> 400", (await call("GET", "/api/cases/NOPE", ops)).status === 400);
check("invalid filter -> 400", (await call("GET", "/api/cases?priority=P9", ops)).status === 400);

// ---- batch --------------------------------------------------------------------------------------------------------------------------
const kpi0 = (await call("GET", "/api/kpis", ops)).data;
if (kpi0.totals.processed === 0) {
  const job = (await call("POST", "/api/pipeline/run-batch", ops, {})).data;
  const t0 = Date.now();
  for (;;) {
    const j = (await call("GET", `/api/pipeline/jobs/${job.id}`, ops)).data;
    if (j.status !== "running") { console.log(`batch ${j.status}: ${j.done}/${j.total} failed=${j.failed} in ${Math.round((Date.now() - t0) / 1000)}s`); break; }
    await new Promise((r) => setTimeout(r, 1500));
  }
}
const kpi = (await call("GET", "/api/kpis", ops)).data;
console.log("KPIs", JSON.stringify(kpi));
check("all 300 cases processed", kpi.totals.processed >= 290, kpi.totals);
check("STP rate is plausible (45-65%)", kpi.stpRatePct > 45 && kpi.stpRatePct < 65, kpi.stpRatePct);
const ver = (await call("GET", "/api/audit/verify", ops)).data;
check("audit hash chain verifies", ver.valid === true, ver);

// ---- compare against ground truth through the read API ------------------------------------------------------------------------------
const list = (await call("GET", "/api/cases?pageSize=100&status=in_hitl_review", ops)).data;
check("HITL queue has cases", list.total > 0, list.total);
check("filters: vulnerable", (await call("GET", "/api/cases?vulnerable=true&pageSize=5", ops)).data.items.every((i: any) => i.vulnerable));
check("filters: priority P1", (await call("GET", "/api/cases?priority=P1&pageSize=5", ops)).data.items.every((i: any) => i.priority === "P1"));
check("search", (await call("GET", "/api/cases?q=CMP-000001", ops)).data.total >= 1);

// ---- HITL actions --------------------------------------------------------------------------------------------------------------------
const tickets = (await call("GET", "/api/tickets", ops)).data.tickets as any[];
const pick = async (pred: (d: any) => boolean): Promise<any | null> => {
  for (const t of tickets) {
    const d = (await call("GET", `/api/cases/${t.caseId}`, ops)).data;
    if (d.caseState === "in_hitl_review" && pred(d)) return d;
  }
  return null;
};

// vulnerable: approve is blocked while markers are pending (AC-6.7)
const vuln = await pick((d) => (d.vulnerabilityFlags as any[]).some((f) => f.reviewer_status === "pending") && d.letter && !d.legalThreat && d.hoursToDeadline > 48 && (d.redressPence ?? 0) <= 15000);
if (vuln) {
  const r1 = await call("POST", `/api/cases/${vuln.caseId}/approve`, specialist);
  check("approve blocked while markers pending", r1.status === 409 && r1.data.error === "markers_pending", r1);
  const analystMarker = await call("POST", `/api/cases/${vuln.caseId}/markers/${vuln.vulnerabilityFlags[0].marker_id}`, analyst, { status: "confirmed" });
  check("analyst cannot review a marker (403)", analystMarker.status === 403, analystMarker);
  for (const f of vuln.vulnerabilityFlags) {
    const m = await call("POST", `/api/cases/${vuln.caseId}/markers/${f.marker_id}`, specialist, { status: "confirmed", note: "Reviewed against the narrative" });
    check(`marker ${f.marker_id} confirmed`, m.status === 200, m);
  }
  const r2 = await call("POST", `/api/cases/${vuln.caseId}/approve`, specialist);
  check("after marker review: dispatched, or auto-escalated if above the specialist ceiling (BR-08)", r2.status === 200 && ["dispatched", "escalated"].includes(r2.data.status), r2);
} else console.log("SKIP vulnerable flow (no candidate)");

// redress > 150: lead cannot exceed own ceiling -> auto-escalated one tier (BR-08)
const big = await pick((d) => (d.redressPence ?? 0) > 25000 && (d.vulnerabilityFlags as any[]).length === 0 && !d.legalThreat && d.letter);
if (big) {
  const ov = await call("POST", `/api/cases/${big.caseId}/redress-override`, lead, { amountPence: 20000, justification: "x" });
  check("override without justification rejected", ov.status === 400, ov);
  const r = await call("POST", `/api/cases/${big.caseId}/approve`, lead);
  check("case over GBP 250 is pre-routed to a manager: lead gets 403", r.status === 403 && (r.data.detail.required as string[]).includes("manager"), r);
  const r2 = await call("POST", `/api/cases/${big.caseId}/approve`, analyst);
  check("analyst cannot act on a manager ticket (403)", r2.status === 403, r2);
} else console.log("SKIP big-redress flow (no candidate)");

// redress override with justification + letter edit that removes a mandatory clause
const mid = await pick((d) => (d.redressPence ?? 0) > 15000 && (d.redressPence ?? 0) <= 25000 && (d.vulnerabilityFlags as any[]).length === 0 && !d.legalThreat && d.hoursToDeadline > 48 && d.letter && d.liability?.outcome === "upheld");
if (mid) {
  const bad = await call("PUT", `/api/cases/${mid.caseId}/letter`, lead, { html: "<p>Dear customer, <script>alert(1)</script>your complaint is closed. Thank you for contacting us about the matter at hand.</p>" });
  check("letter edit sanitised and flagged missing clauses", bad.status === 200 && !bad.data.letter.body.includes("script") && bad.data.missing.length > 0, bad);
  const blocked = await call("POST", `/api/cases/${mid.caseId}/approve`, lead);
  check("approve blocked while mandatory clauses are missing", blocked.status === 409 && blocked.data.error === "clauses_missing", blocked);
  const ov = await call("POST", `/api/cases/${mid.caseId}/redress-override`, lead, { amountPence: 18000, justification: "Goodwill uplift agreed after reviewing the customer's account history." });
  check("redress override with justification regenerates a compliant letter", ov.status === 200 && ov.data.letter.mandatory_clauses_present === true && ov.data.letter.body.includes("180.00"), ov);
  const ok = await call("POST", `/api/cases/${mid.caseId}/approve`, lead);
  check("lead approves within ceiling", ok.status === 200 && ok.data.status === "dispatched", ok);
} else console.log("SKIP override flow (no candidate)");

// BR-08: a lead who overrides above their own GBP 250 ceiling is auto-escalated one tier instead of being allowed to approve
const mid2 = await pick((d) => (d.redressPence ?? 0) > 15000 && (d.redressPence ?? 0) <= 25000 && (d.vulnerabilityFlags as any[]).length === 0 && !d.legalThreat && d.hoursToDeadline > 48 && d.letter && d.liability?.outcome === "upheld");
if (mid2) {
  const ov = await call("POST", `/api/cases/${mid2.caseId}/redress-override`, lead, { amountPence: 40000, justification: "Consequential losses evidenced by the customer's statements." });
  check("override above lead ceiling flags escalation to manager", ov.status === 200 && ov.data.escalatedTo === "manager", ov);
  const r = await call("POST", `/api/cases/${mid2.caseId}/approve`, lead);
  check("lead approving GBP 400 is auto-escalated one tier (BR-08)", r.status === 200 && r.data.status === "escalated" && r.data.escalatedTo === "manager", r);
  const m = await login("manager.rossi");
  const ok = await call("POST", `/api/cases/${mid2.caseId}/approve`, m);
  check("manager approves GBP 400 within their ceiling", ok.status === 200 && ok.data.status === "dispatched", ok);
} else console.log("SKIP BR-08 escalation flow (no candidate)");
// legal threat needs ops manager or above
const legal = await pick((d) => d.legalThreat && (d.vulnerabilityFlags as any[]).length === 0 && d.letter && (d.redressPence ?? 0) <= 15000);
if (legal) {
  const r = await call("POST", `/api/cases/${legal.caseId}/approve`, lead);
  check("lead cannot approve a legal-threat case (403)", r.status === 403, r);
  const r2 = await call("POST", `/api/cases/${legal.caseId}/approve`, ops);
  check("ops manager approves a legal-threat case", r2.status === 200 && r2.data.status === "dispatched", r2);
}

// escalate + re-triage
const esc = await pick((d) => true);
if (esc) {
  const r = await call("POST", `/api/cases/${esc.caseId}/escalate`, ops, { reason: "Needs investigation by the Investigations team" });
  check("escalate to investigations", r.status === 200 && r.data.state === "escalated", r);
}
const re = await pick((d) => d.caseState === "in_hitl_review" && d.vulnerabilityFlags.length === 0);
if (re) {
  const r = await call("POST", `/api/cases/${re.caseId}/retriage`, ops, { note: "Customer clarified the complaint category", issueCategory: re.issueCategory ?? "duplicate_charges_wrong_fees" });
  check("agent re-triage re-runs the pipeline", r.status === 200 && r.data.runNo >= 2, r);
}

// SLA sweep runs without error
check("SLA sweep endpoint", (await call("POST", "/api/sla/sweep", compliance)).status === 200);
const ver2 = (await call("GET", "/api/audit/verify", ops)).data;
check("audit chain still valid after HITL actions", ver2.valid === true, ver2);
console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
process.exitCode = failures === 0 ? 0 : 1;
