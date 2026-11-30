"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button, InlineNotification, ProgressBar, StructuredListBody, StructuredListCell, StructuredListRow, StructuredListWrapper } from "@carbon/react";
import { api, errorText, gbp, label } from "@/lib/client";

interface Kpis {
  totalActiveCases: number; inFlightPipeline: number; p1BreachRisk: number; avgRedressPence: number; stpRatePct: number; hitlQueueDepth: number; deadlineAtRisk: number;
  totals: { cases: number; processed: number; stpDispatched: number; duplicates: number; legalThreat: number }; p95PipelineMs: number; byState: Record<string, number>; generatedAt: string;
}
interface Job { id: string; status: string; total: number; done: number; failed: number }

function Kpi({ title, value, caption, tone }: { title: string; value: string | number; caption?: string; tone?: "warn" | "danger" }): ReactNode {
  return (
    <div className={`kpi ${tone ?? ""}`}>
      <div className="caption">{title}</div>
      <div className="value">{value}</div>
      {caption && <div className="caption">{caption}</div>}
    </div>
  );
}

export default function Dashboard(): ReactNode {
  const [k, setK] = useState<Kpis | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(() => { api<Kpis>("kpis").then(setK).catch((e) => setErr(errorText(e))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setInterval(() => { api<Job>(`pipeline/jobs/${job.id}`).then((j) => { setJob(j); if (j.status !== "running") load(); }).catch(() => undefined); }, 1500);
    return () => clearInterval(t);
  }, [job, load]);

  const runBatch = async (): Promise<void> => {
    setErr("");
    try { setJob(await api<Job>("pipeline/run-batch", { method: "POST", body: {} })); } catch (e) { setErr(errorText(e)); }
  };

  return (
    <div className="page">
      <div className="row-gap" style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <h1>Dashboard</h1>
        <div className="row-gap">
          <Button kind="tertiary" size="md" onClick={load}>Refresh</Button>
          <Button size="md" onClick={runBatch} disabled={job?.status === "running"}>Process pending complaints</Button>
        </div>
      </div>
      {err && <InlineNotification kind="error" title="Error" subtitle={err} onCloseButtonClick={() => setErr("")} />}
      {job && (
        <div className="card">
          <ProgressBar label={`Pipeline batch ${job.status}`} value={job.done} max={Math.max(1, job.total)} helperText={`${job.done} of ${job.total} processed, ${job.failed} failed`} status={job.status === "completed" ? "finished" : job.failed ? "error" : "active"} />
        </div>
      )}
      {k && (
        <>
          <div className="kpi-grid">
            <Kpi title="Total active cases" value={k.totalActiveCases} caption={`${k.totals.cases} complaints in total`} />
            <Kpi title="In-flight pipeline" value={k.inFlightPipeline} caption="Currently in AGN1-AGN4" />
            <Kpi title="P1 breach risk" value={k.p1BreachRisk} tone={k.p1BreachRisk > 0 ? "danger" : undefined} caption="P1 cases held or due within 2h" />
            <Kpi title="Avg redress payout" value={gbp(k.avgRedressPence)} caption="Across cases with redress" />
            <Kpi title="STP rate" value={`${k.stpRatePct}%`} caption={`${k.totals.stpDispatched} of ${k.totals.processed} processed straight through`} />
            <Kpi title="HITL queue depth" value={k.hitlQueueDepth} tone={k.hitlQueueDepth > 0 ? "warn" : undefined} caption="Open human review tickets" />
            <Kpi title="Deadline at risk" value={k.deadlineAtRisk} tone={k.deadlineAtRisk > 0 ? "danger" : undefined} caption="FCA deadline under 48 hours" />
            <Kpi title="p95 pipeline latency" value={`${k.p95PipelineMs} ms`} caption="Target: under 2 minutes" />
          </div>
          <div className="two-col">
            <div className="card">
              <h3>Cases by state</h3>
              <StructuredListWrapper isCondensed aria-label="Cases by state">
                <StructuredListBody>
                  {Object.entries(k.byState).filter(([, n]) => n > 0).map(([s, n]) => (
                    <StructuredListRow key={s}>
                      <StructuredListCell><Link href={`/cases?status=${s}`}>{label(s)}</Link></StructuredListCell>
                      <StructuredListCell>{n}</StructuredListCell>
                    </StructuredListRow>
                  ))}
                </StructuredListBody>
              </StructuredListWrapper>
            </div>
            <div className="card">
              <h3>Alerts</h3>
              <div className="stack">
                <InlineNotification kind="warning" lowContrast hideCloseButton title="Legal threats" subtitle={`${k.totals.legalThreat} cases need an operations manager`} />
                <InlineNotification kind="error" lowContrast hideCloseButton title="FCA deadline under 48h" subtitle={`${k.deadlineAtRisk} active cases`} />
                <InlineNotification kind="info" lowContrast hideCloseButton title="Duplicates suppressed" subtitle={`${k.totals.duplicates} follow-up complaints linked to an open case`} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
