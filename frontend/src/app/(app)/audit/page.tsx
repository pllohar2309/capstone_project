"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button, InlineNotification, StructuredListBody, StructuredListCell, StructuredListHead, StructuredListRow, StructuredListWrapper, Tag } from "@carbon/react";
import { api, errorText, label } from "@/lib/client";

interface Verify { valid: boolean; checked: number; brokenAt?: { sequence: number; reason?: string } }
interface Stat { tool: string; status: string; calls: number; avgLatencyMs: number }
const TOOL_REF: Record<string, string> = { "secure-query-executor": "TOL1", "context-broker-hybrid-query": "TOL2", "notification-service": "TOL3", "audit-logger": "TOL4" };

export default function AuditPage(): ReactNode {
  const [v, setV] = useState<Verify | null>(null);
  const [stats, setStats] = useState<Stat[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const verify = async (): Promise<void> => { setBusy(true); try { setV(await api<Verify>("audit/verify")); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  useEffect(() => { void verify(); api<{ stats: Stat[] }>("mcp/stats").then((d) => setStats(d.stats)).catch((e) => setErr(errorText(e))); }, []);
  return (
    <div className="page">
      <h1>Audit &amp; MCP tools</h1>
      {err && <InlineNotification kind="error" title="Error" subtitle={err} onCloseButtonClick={() => setErr("")} />}
      <div className="card">
        <h3>Hash-chain verification</h3>
        <p className="muted">Recomputes SHA-256(previous hash + canonical record) over the whole append-only audit table. Any edited or deleted record breaks the chain. The database also rejects UPDATE and DELETE.</p>
        {v && (v.valid
          ? <InlineNotification kind="success" hideCloseButton lowContrast title="Chain intact" subtitle={`${v.checked} records verified.`} />
          : <InlineNotification kind="error" hideCloseButton title="Tampering detected" subtitle={`The chain breaks at record #${v.brokenAt?.sequence ?? "?"}.`} />)}
        <Button kind="tertiary" disabled={busy} onClick={verify}>Verify again</Button>
      </div>
      <div className="card">
        <h3>MCP tool calls</h3>
        <StructuredListWrapper isCondensed aria-label="MCP calls">
          <StructuredListHead><StructuredListRow head><StructuredListCell head>Tool</StructuredListCell><StructuredListCell head>Outcome</StructuredListCell><StructuredListCell head>Calls</StructuredListCell><StructuredListCell head>Avg latency</StructuredListCell></StructuredListRow></StructuredListHead>
          <StructuredListBody>
            {stats.map((s) => (
              <StructuredListRow key={`${s.tool}${s.status}`}>
                <StructuredListCell>{TOOL_REF[s.tool] ?? ""} {s.tool}</StructuredListCell>
                <StructuredListCell><Tag size="sm" type={s.status === "ok" ? "green" : "red"}>{label(s.status)}</Tag></StructuredListCell>
                <StructuredListCell>{s.calls}</StructuredListCell>
                <StructuredListCell>{s.avgLatencyMs} ms</StructuredListCell>
              </StructuredListRow>
            ))}
          </StructuredListBody>
        </StructuredListWrapper>
      </div>
    </div>
  );
}
