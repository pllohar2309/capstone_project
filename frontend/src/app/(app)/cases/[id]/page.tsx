"use client";
import { use, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Button, InlineNotification, Modal, Tab, TabList, TabPanel, TabPanels, Tabs, Tag, TextArea, TextInput, Select, SelectItem } from "@carbon/react";
import { api, errorText, gbp, label } from "@/lib/client";

const LetterEditor = dynamic(() => import("@/components/LetterEditor").then((m) => m.LetterEditor), { ssr: false });

interface Flag { marker_id: string; category: string; detection_confidence: number; reviewer_status: string; evidence_span?: string; source?: string; borderline?: boolean }
interface Letter { template_id: string; body: string; mandatory_clauses_present: boolean; missing_clauses?: string[]; version: number }
interface Detail {
  caseId: string; caseState: string; holdReason: string | null; rawComplaintText: string; channel: string; issueCategory: string | null; categoryConfidence: number | null; slaTier: string | null;
  sentimentScore: number | null; routingDecision: string | null; vulnerabilityFlags: Flag[]; legalThreat: boolean; injectionSuspected: boolean; duplicateOf: string | null; aggregateConfidence: number | null;
  redressPence: number | null; approvalTier: string | null; hoursToDeadline: number; fcaDeadlineAt: string; deadlineType: string; letter: Letter | null; stpDecision: { stp_decision: string; hitl_reasons: string[]; hard_stop_flags: Record<string, boolean> } | null;
  liability: { outcome: string; uphold_scope: string; disp_citations: string[]; precedent_citations: string[]; reasoning: string; grounding_confidence: number; redress_band: string | null } | null;
  redress: { verified_loss: number; band_payout: number; redress_amount: number; override?: { by: string; justification: string } } | null; policyEscalation: string | null;
  evidencePackage: { completeness_flag: string; gaps: string[]; conflicts: string[]; timeline_summary: string; items: { source_system: string; record_id: string; event_timestamp: string }[]; source_status: { source_system: string; completeness_flag: string; records: number }[] } | null;
  customer: { displayName: string; tier: string; preferredChannel: string };
  ticket: { ticketId: string; kind: string; requiredRoles: string[]; dueAt: string; status: string; reasons: string[] } | null;
  reviews: { id: number; reviewerId: string; reviewerRole: string; action: string; justification: string | null; createdAt: string }[];
  dispatches: { dispatchId: string; kind: string; channel: string; status: string; at: string }[];
}
interface Step { stepId: string; name: string; agent: string; zone: string; kind: string; status: string; latencyMs: number | null; confidence: number | null; hardStops: Record<string, boolean> | null; summary: string; mcpCalls: { tool: string; status: string; attempts: number; latencyMs: number; system?: string }[] }
interface AuditRow { sequence: number; stepId: string; agentId: string; reasoning: string; confidence: number; hitlAction: string | null; mcpCalls: unknown[]; dataSources: string[]; fcaRuleRefs: string[]; previousHash: string; immutableHash: string; createdAt: string }

const CATEGORIES = ["duplicate_charges_wrong_fees", "atm_payment_failures", "unauthorised_transactions", "mortgage_loan_disputes", "account_closure_switching", "data_privacy_concerns"];
const ACTIONABLE = ["in_hitl_review", "escalated"];

export default function CaseDetail({ params }: { params: Promise<{ id: string }> }): ReactNode {
  const { id } = use(params);
  const [d, setD] = useState<Detail | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [msg, setMsg] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const [html, setHtml] = useState("");
  const [dirty, setDirty] = useState(false);
  const [modal, setModal] = useState<null | "override" | "retriage" | "escalate">(null);
  const [amount, setAmount] = useState("");
  const [just, setJust] = useState("");
  const [cat, setCat] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [c, s, a] = await Promise.all([api<Detail>(`cases/${id}`), api<{ steps: Step[] }>(`cases/${id}/steps`), api<{ records: AuditRow[] }>(`cases/${id}/audit`)]);
    setD(c); setSteps(s.steps); setAudit(a.records); setHtml(c.letter?.body ?? ""); setDirty(false);
  }, [id]);
  useEffect(() => { load().catch((e) => setMsg({ kind: "error", text: errorText(e) })); }, [load]);

  const act = async (fn: () => Promise<string | void>): Promise<void> => {
    setBusy(true); setMsg(null);
    try { const t = await fn(); if (t) setMsg({ kind: "success", text: t }); await load(); } catch (e) { setMsg({ kind: "error", text: errorText(e) }); } finally { setBusy(false); setModal(null); }
  };

  if (!d) return <div className="page">{msg ? <InlineNotification kind="error" title="Error" subtitle={msg.text} hideCloseButton /> : "Loading..."}</div>;
  const actionable = ACTIONABLE.includes(d.caseState) && d.ticket?.status === "open";
  const pending = d.vulnerabilityFlags.filter((f) => f.reviewer_status === "pending").length;
  const over150 = (d.redressPence ?? 0) > 15000;
  const under48 = d.hoursToDeadline < 48 && d.caseState !== "closed";
  const hardStops = d.stpDecision?.hard_stop_flags ?? {};

  return (
    <div className="page">
      <div className="row-gap" style={{ justifyContent: "space-between" }}>
        <h1>{d.caseId} <Tag type={d.caseState === "closed" ? "green" : d.caseState === "on_hold" ? "red" : "purple"}>{label(d.caseState)}</Tag></h1>
        <Link href="/cases">Back to complaints</Link>
      </div>
      {msg && <InlineNotification kind={msg.kind} title={msg.kind === "error" ? "Error" : "Done"} subtitle={msg.text} onCloseButtonClick={() => setMsg(null)} />}

      <div className="stack" aria-label="Alerts">
        {d.vulnerabilityFlags.length > 0 && <InlineNotification kind="warning" hideCloseButton title="Vulnerable customer detected" subtitle={`${d.vulnerabilityFlags.length} Consumer Duty marker(s); ${pending} pending review. Automatic dispatch is blocked.`} />}
        {over150 && <InlineNotification kind="warning" hideCloseButton title="Redress above £150" subtitle={`${gbp(d.redressPence)} requires supervisor approval (approval tier: ${label(d.approvalTier)}).`} />}
        {d.legalThreat && <InlineNotification kind="error" hideCloseButton title="Legal threat" subtitle="Operations manager approval is required." />}
        {under48 && <InlineNotification kind="error" hideCloseButton title="FCA deadline under 48 hours" subtitle={`${d.hoursToDeadline}h remaining (${d.deadlineType === "SRC_DISP_1_4" ? "DISP 1.4 summary resolution" : "DISP 1.6 final response"}).`} />}
        {d.injectionSuspected && <InlineNotification kind="warning" hideCloseButton title="Possible prompt injection" subtitle="The complaint text contained instruction-like content and was treated as data only." />}
        {d.holdReason && <InlineNotification kind="error" hideCloseButton title="Case on hold" subtitle={label(d.holdReason)} />}
      </div>

      <Tabs>
        <TabList aria-label="Case sections" contained>
          <Tab>Human validation</Tab><Tab>Agent execution monitor</Tab><Tab>Evidence</Tab><Tab>Audit trail</Tab>
        </TabList>
        <TabPanels>
          <TabPanel>
            <div className="two-col">
              <div>
                <div className="card">
                  <h3>Complaint</h3>
                  <p className="muted">{d.customer.displayName} - {label(d.channel)} - {label(d.issueCategory)} {d.categoryConfidence != null && `(${Math.round(d.categoryConfidence * 100)}% confidence)`}</p>
                  <p className="complaint-text">{d.rawComplaintText}</p>
                  <p className="muted gap-top">Route: {d.routingDecision ?? "-"} - Priority {d.slaTier ?? "-"} - Sentiment {d.sentimentScore ?? "-"}/100</p>
                </div>
                <div className="card">
                  <h3>Resolution letter {d.letter && <Tag size="sm" type={d.letter.mandatory_clauses_present ? "green" : "red"}>{d.letter.mandatory_clauses_present ? "Mandatory clauses present" : "Clauses missing"}</Tag>}</h3>
                  {d.letter ? (
                    <>
                      {!d.letter.mandatory_clauses_present && <InlineNotification kind="error" hideCloseButton lowContrast title="Cannot dispatch" subtitle={`Missing: ${(d.letter.missing_clauses ?? []).join(", ")}`} />}
                      <LetterEditor html={html} readOnly={!actionable} onChange={(h) => { setHtml(h); setDirty(true); }} />
                      {actionable && <Button className="gap-top" kind="secondary" disabled={!dirty || busy} onClick={() => act(async () => { await api(`cases/${id}/letter`, { method: "PUT", body: { html } }); return "Letter saved and re-checked."; })}>Save letter</Button>}
                    </>
                  ) : <p className="muted">No letter has been drafted (the case needs manual handling).</p>}
                </div>
              </div>
              <div>
                <div className="card">
                  <h3>Determination</h3>
                  {d.liability ? (
                    <div className="stack">
                      <div><Tag type={d.liability.outcome === "upheld" ? "red" : "green"}>{d.liability.outcome === "upheld" ? (d.liability.uphold_scope === "partial" ? "Partially upheld" : "Uphold") : "Reject"}</Tag> <span className="muted">grounding {Math.round(d.liability.grounding_confidence * 100)}%</span></div>
                      <div><strong>Aggregate confidence:</strong> {d.aggregateConfidence != null ? `${Math.round(d.aggregateConfidence * 100)}%` : "-"}</div>
                      <div><strong>DISP citations:</strong> {d.liability.disp_citations.join(", ")}</div>
                      <div><strong>Precedents:</strong> <span className="mono">{d.liability.precedent_citations.join(", ")}</span></div>
                      <div><strong>Redress:</strong> {gbp(d.redressPence)} {d.redress && <span className="muted">(verified loss {gbp(Math.round(d.redress.verified_loss * 100))} + band payout {gbp(Math.round(d.redress.band_payout * 100))})</span>}</div>
                      {d.redress?.override && <p className="muted">Overridden by {d.redress.override.by}: {d.redress.override.justification}</p>}
                      <p className="muted">{d.liability.reasoning}</p>
                    </div>
                  ) : <p className="muted">{d.policyEscalation ? `Policy agent escalated: ${label(d.policyEscalation)}. No determination was asserted.` : "No determination."}</p>}
                  {d.stpDecision && <div className="gap-top"><strong>STP gate:</strong> {d.stpDecision.stp_decision === "stp_dispatch" ? <Tag type="green">Straight-through</Tag> : <Tag type="purple">Human review</Tag>} {d.stpDecision.hitl_reasons.map((r) => <Tag key={r} size="sm" type="gray">{label(r)}</Tag>)}
                    {Object.entries(hardStops).filter(([, v]) => v).map(([k]) => <Tag key={k} size="sm" type="red">{label(k)}</Tag>)}</div>}
                </div>

                {d.vulnerabilityFlags.length > 0 && (
                  <div className="card">
                    <h3>Consumer Duty markers</h3>
                    {d.vulnerabilityFlags.map((f) => (
                      <div key={f.marker_id} className="hash-row">
                        <div><strong>{label(f.marker_id)}</strong> <Tag size="sm" type={f.reviewer_status === "pending" ? "warm-gray" : f.reviewer_status === "confirmed" ? "green" : "gray"}>{label(f.reviewer_status)}</Tag> {f.borderline && <Tag size="sm" type="gray">Borderline</Tag>}</div>
                        <div className="muted">{Math.round(f.detection_confidence * 100)}% - {f.source}{f.evidence_span ? ` - "${f.evidence_span}"` : ""}</div>
                        {actionable && f.reviewer_status === "pending" && (
                          <div className="row-gap" style={{ marginTop: 8 }}>
                            <Button size="sm" disabled={busy} onClick={() => act(async () => { await api(`cases/${id}/markers/${f.marker_id}`, { method: "POST", body: { status: "confirmed" } }); return "Marker confirmed."; })}>Confirm</Button>
                            <Button size="sm" kind="tertiary" disabled={busy} onClick={() => act(async () => { await api(`cases/${id}/markers/${f.marker_id}`, { method: "POST", body: { status: "rejected" } }); return "Marker rejected."; })}>Reject</Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="card">
                  <h3>Actions</h3>
                  {d.ticket && <p className="muted">Ticket {d.ticket.ticketId} - due {new Date(d.ticket.dueAt).toLocaleString("en-GB")} - requires {d.ticket.requiredRoles.map(label).join(" / ")}</p>}
                  {actionable ? (
                    <div className="stack">
                      {pending > 0 && <InlineNotification kind="info" hideCloseButton lowContrast title="Approve is blocked" subtitle="Review every vulnerability marker first." />}
                      <div className="row-gap">
                        <Button disabled={busy || pending > 0 || !d.letter || !d.letter.mandatory_clauses_present || dirty} onClick={() => act(async () => {
                          const r = await api<{ status: string; escalatedTo?: string }>(`cases/${id}/approve`, { method: "POST" });
                          return r.status === "escalated" ? `Above your approval ceiling: escalated to ${label(r.escalatedTo)}.` : r.status === "dispatched" ? "Approved and dispatched." : "Dispatch failed; case held for retry.";
                        })}>Approve &amp; dispatch</Button>
                        <Button kind="tertiary" disabled={busy} onClick={() => { setCat(d.issueCategory ?? ""); setModal("retriage"); }}>Request agent re-triage</Button>
                        <Button kind="danger--tertiary" disabled={busy} onClick={() => setModal("escalate")}>Escalate to investigations</Button>
                      </div>
                      {d.liability?.outcome === "upheld" && <Button kind="ghost" size="sm" disabled={busy} onClick={() => { setAmount(String((d.redressPence ?? 0) / 100)); setModal("override"); }}>Override redress amount</Button>}
                      {dirty && <p className="muted">Save the letter before approving.</p>}
                    </div>
                  ) : d.caseState === "on_hold" ? (
                    <Button disabled={busy} onClick={() => act(async () => { const r = await api<{ state: string }>(`cases/${id}/resume`, { method: "POST" }); return `Hold released: ${label(r.state)}.`; })}>Release hold (operations)</Button>
                  ) : <p className="muted">{d.caseState === "closed" ? "This case is closed." : "No review action is available."}</p>}
                  {d.dispatches.length > 0 && <p className="muted gap-top">Dispatched: {d.dispatches.map((x) => `${x.dispatchId} via ${x.channel}`).join(", ")}</p>}
                </div>
                {d.reviews.length > 0 && (
                  <div className="card"><h3>Review history</h3>{d.reviews.map((r) => <div key={r.id} className="hash-row"><strong>{label(r.action)}</strong> <span className="muted">{r.reviewerId} ({label(r.reviewerRole)}) - {new Date(r.createdAt).toLocaleString("en-GB")}</span>{r.justification && <div className="muted">{r.justification}</div>}</div>)}</div>
                )}
              </div>
            </div>
          </TabPanel>

          <TabPanel>
            <div className="step-grid">
              {steps.map((s) => (
                <div key={s.stepId} className={`step ${s.status}`}>
                  <div><span className="id">{s.stepId}</span> <Tag size="sm" type={s.kind === "ENG1" ? "teal" : "blue"}>{s.kind === "ENG1" ? "Rule engine" : s.agent}</Tag> <Tag size="sm" type={s.zone === "AMBER" ? "warm-gray" : "green"}>{s.zone}</Tag></div>
                  <div>{s.name}</div>
                  <div className="muted">{label(s.status)}{s.latencyMs != null ? ` - ${s.latencyMs} ms` : ""}{s.confidence != null ? ` - confidence ${Math.round(s.confidence * 100)}%` : ""}</div>
                  {s.hardStops && Object.entries(s.hardStops).filter(([, v]) => v).map(([k]) => <Tag key={k} size="sm" type="red">{label(k)}</Tag>)}
                  {s.mcpCalls.map((m, i) => <Tag key={i} size="sm" type={m.status === "ok" ? "outline" : "red"}>{m.tool}{m.system ? `:${m.system}` : ""} {m.status}{m.attempts > 1 ? ` x${m.attempts}` : ""}</Tag>)}
                  {s.summary && <div className="muted" style={{ fontSize: 12 }}>{s.summary}</div>}
                </div>
              ))}
            </div>
          </TabPanel>

          <TabPanel>
            {d.evidencePackage ? (
              <div className="card">
                <h3>Evidence package <Tag type={d.evidencePackage.completeness_flag === "complete" ? "green" : "red"}>{label(d.evidencePackage.completeness_flag)}</Tag></h3>
                <p>{d.evidencePackage.timeline_summary}</p>
                {d.evidencePackage.gaps.map((g) => <InlineNotification key={g} kind="warning" lowContrast hideCloseButton title="Gap" subtitle={g} />)}
                {d.evidencePackage.conflicts.map((g) => <InlineNotification key={g} kind="warning" lowContrast hideCloseButton title="Conflict" subtitle={g} />)}
                <div className="row-gap gap-top">{d.evidencePackage.source_status.map((s) => <Tag key={s.source_system} type={s.completeness_flag === "complete" ? "green" : s.completeness_flag === "not_applicable" ? "gray" : "red"}>{s.source_system}: {s.records} records ({s.completeness_flag})</Tag>)}</div>
                <h4 className="gap-top">Records (source system and record id are mandatory)</h4>
                {d.evidencePackage.items.map((i) => <div key={`${i.source_system}${i.record_id}`} className="hash-row mono">{i.event_timestamp.slice(0, 16).replace("T", " ")} - {i.source_system} - {i.record_id}</div>)}
              </div>
            ) : <p className="muted">No evidence was assembled for this case.</p>}
          </TabPanel>

          <TabPanel>
            {audit.map((a) => (
              <div key={a.sequence} className="hash-row">
                <div><strong>#{a.sequence} {a.stepId}</strong> <Tag size="sm" type="gray">{a.agentId}</Tag> {a.hitlAction && <Tag size="sm" type="purple">{label(a.hitlAction)}</Tag>} <span className="muted">confidence {Math.round(a.confidence * 100)}% - {new Date(a.createdAt).toLocaleString("en-GB")}</span></div>
                <div>{a.reasoning}</div>
                {(a.fcaRuleRefs.length > 0 || a.dataSources.length > 0) && <div className="muted">{a.fcaRuleRefs.length > 0 && `FCA refs: ${a.fcaRuleRefs.join(", ")}. `}{a.dataSources.length > 0 && `Sources: ${a.dataSources.join(", ")}`}</div>}
                <div className="mono muted">prev {a.previousHash.slice(0, 16)}... hash {a.immutableHash.slice(0, 16)}...</div>
              </div>
            ))}
          </TabPanel>
        </TabPanels>
      </Tabs>

      <Modal open={modal === "override"} modalHeading="Override redress amount" primaryButtonText="Apply override" secondaryButtonText="Cancel" primaryButtonDisabled={busy || just.trim().length < 15 || !/^\d+(\.\d{1,2})?$/.test(amount)} onRequestClose={() => setModal(null)} onRequestSubmit={() => act(async () => {
        const r = await api<{ escalatedTo: Role | null }>(`cases/${id}/redress-override`, { method: "POST", body: { amountPence: Math.round(Number(amount) * 100), justification: just } }); setJust("");
        return r.escalatedTo ? `Override applied; above your ceiling so it now needs ${label(r.escalatedTo)} approval. The letter was regenerated.` : "Override applied and the letter regenerated.";
      })}>
        <div className="stack">
          <TextInput id="amount" labelText="New total redress (GBP)" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <TextArea id="just" labelText="Justification (mandatory, at least 15 characters)" value={just} onChange={(e) => setJust(e.target.value)} maxCount={1000} enableCounter />
        </div>
      </Modal>
      <Modal open={modal === "retriage"} modalHeading="Request agent re-triage" primaryButtonText="Re-run pipeline" secondaryButtonText="Cancel" primaryButtonDisabled={busy || just.trim().length < 5} onRequestClose={() => setModal(null)} onRequestSubmit={() => act(async () => { await api(`cases/${id}/retriage`, { method: "POST", body: { note: just, ...(cat ? { issueCategory: cat } : {}) } }); setJust(""); return "Pipeline re-run completed."; })}>
        <div className="stack">
          <Select id="cat" labelText="Corrected category (optional)" value={cat} onChange={(e) => setCat(e.target.value)}><SelectItem value="" text="Let the agent decide" />{CATEGORIES.map((c) => <SelectItem key={c} value={c} text={label(c)} />)}</Select>
          <TextArea id="note" labelText="Reason" value={just} onChange={(e) => setJust(e.target.value)} maxCount={500} enableCounter />
        </div>
      </Modal>
      <Modal open={modal === "escalate"} modalHeading="Escalate to investigations" primaryButtonText="Escalate" danger secondaryButtonText="Cancel" primaryButtonDisabled={busy || just.trim().length < 5} onRequestClose={() => setModal(null)} onRequestSubmit={() => act(async () => { await api(`cases/${id}/escalate`, { method: "POST", body: { reason: just } }); setJust(""); return "Escalated to Investigations."; })}>
        <TextArea id="reason" labelText="Reason" value={just} onChange={(e) => setJust(e.target.value)} maxCount={500} enableCounter />
      </Modal>
    </div>
  );
}
type Role = string;
