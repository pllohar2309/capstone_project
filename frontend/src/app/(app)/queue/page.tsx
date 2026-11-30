"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button, InlineNotification, StructuredListBody, StructuredListCell, StructuredListHead, StructuredListRow, StructuredListWrapper, Tag } from "@carbon/react";
import { api, errorText, gbp, label } from "@/lib/client";

interface Ticket { ticketId: string; caseId: string; kind: string; reasons: string[]; requiredRoles: string[]; status: string; tier: number; dueAt: string; minutesRemaining: number; priority: string | null; category: string | null; redressPence: number | null }

const fmt = (m: number): string => (m < 0 ? `overdue ${Math.round(-m / 60)}h ${(-m) % 60}m` : m >= 120 ? `${Math.round(m / 60)}h` : `${m}m`);

export default function Queue(): ReactNode {
  const [t, setT] = useState<Ticket[]>([]);
  const [err, setErr] = useState("");
  const [swept, setSwept] = useState<string>("");
  const load = useCallback(() => { api<{ tickets: Ticket[] }>("tickets?status=open").then((d) => setT(d.tickets)).catch((e) => setErr(errorText(e))); }, []);
  useEffect(() => { load(); const i = setInterval(load, 15_000); return () => clearInterval(i); }, [load]);
  const sweep = async (): Promise<void> => {
    try { const r = await api<{ breached: number }>("sla/sweep", { method: "POST" }); setSwept(`${r.breached} SLA breach(es) moved on hold and escalated.`); load(); } catch (e) { setErr(errorText(e)); }
  };
  return (
    <div className="page">
      <div className="row-gap" style={{ justifyContent: "space-between" }}><h1>Review queue</h1><Button kind="tertiary" onClick={sweep}>Run SLA sweep now</Button></div>
      <p className="muted">Ordered by due time. An unreviewed ticket past its SLA puts the case on hold and escalates it one tier (BR-09 to BR-12).</p>
      {err && <InlineNotification kind="error" title="Error" subtitle={err} onCloseButtonClick={() => setErr("")} />}
      {swept && <InlineNotification kind="info" title="SLA sweep" subtitle={swept} onCloseButtonClick={() => setSwept("")} />}
      <StructuredListWrapper aria-label="Review queue">
        <StructuredListHead><StructuredListRow head><StructuredListCell head>Case</StructuredListCell><StructuredListCell head>Reasons</StructuredListCell><StructuredListCell head>Needs</StructuredListCell><StructuredListCell head>Redress</StructuredListCell><StructuredListCell head>Due</StructuredListCell></StructuredListRow></StructuredListHead>
        <StructuredListBody>
          {t.map((x) => (
            <StructuredListRow key={x.ticketId}>
              <StructuredListCell><Link href={`/cases/${x.caseId}`}>{x.caseId}</Link> {x.priority && <Tag size="sm" type={x.priority === "P1" ? "red" : "gray"}>{x.priority}</Tag>} {x.kind === "investigation" && <Tag size="sm" type="purple">Investigation</Tag>}</StructuredListCell>
              <StructuredListCell>{x.reasons.map((r) => <Tag key={r} size="sm" type="gray">{label(r)}</Tag>)}</StructuredListCell>
              <StructuredListCell>{x.requiredRoles.map(label).join(" / ")}</StructuredListCell>
              <StructuredListCell>{gbp(x.redressPence)}</StructuredListCell>
              <StructuredListCell><Tag size="sm" type={x.minutesRemaining < 0 ? "red" : x.minutesRemaining < 60 ? "magenta" : "green"}>{fmt(x.minutesRemaining)}</Tag></StructuredListCell>
            </StructuredListRow>
          ))}
        </StructuredListBody>
      </StructuredListWrapper>
      {t.length === 0 && !err && <p className="muted gap-top">The review queue is empty.</p>}
    </div>
  );
}
