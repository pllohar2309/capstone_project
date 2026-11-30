"use client";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DataTable, Pagination, Search, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow, Tag } from "@carbon/react";
import { api, errorText, gbp, label } from "@/lib/client";

interface Item {
  caseId: string; customerName: string; channel: string; category: string | null; priority: "P1" | "P2" | "P3" | null; sentiment: number | null; state: string; holdReason: string | null;
  vulnerable: boolean; legalThreat: boolean; redressPence: number | null; confidence: number | null; hoursToDeadline: number; route: string | null; stpDecision: string | null;
}
interface Page { total: number; items: Item[] }

const STATES = ["intake", "triaged", "evidence_assembled", "policy_determined", "stp_gate", "dispatched", "in_hitl_review", "on_hold", "escalated", "closed"];
const CHANNELS = ["call_centre", "branch", "mobile_app", "email", "social_media"];
const CATEGORIES = ["duplicate_charges_wrong_fees", "atm_payment_failures", "unauthorised_transactions", "mortgage_loan_disputes", "account_closure_switching", "data_privacy_concerns"];
const HEADERS = [
  { key: "caseId", header: "Case" }, { key: "customer", header: "Customer" }, { key: "category", header: "Category" }, { key: "priority", header: "Priority" }, { key: "sentiment", header: "Sentiment" },
  { key: "state", header: "State" }, { key: "flags", header: "Flags" }, { key: "redress", header: "Redress" }, { key: "deadline", header: "To deadline" },
];
const tone = (s: string): "green" | "red" | "blue" | "gray" | "purple" | "cyan" => (s === "closed" ? "green" : s === "on_hold" ? "red" : s === "in_hitl_review" ? "purple" : s === "escalated" ? "red" : s === "intake" ? "gray" : "blue");

function Filter({ id, text, value, options, set }: { id: string; text: string; value: string; options: string[]; set: (v: string) => void }): ReactNode {
  return (
    <Select id={id} labelText={text} size="sm" value={value} onChange={(e) => set(e.target.value)}>
      <SelectItem value="" text="All" />
      {options.map((o) => <SelectItem key={o} value={o} text={label(o)} />)}
    </Select>
  );
}

function Cases(): ReactNode {
  const router = useRouter();
  const sp = useSearchParams();
  const [data, setData] = useState<Page | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState(sp.get("q") ?? "");
  const page = Number(sp.get("page") ?? "1");
  const pageSize = Number(sp.get("pageSize") ?? "25");

  const set = (k: string, v: string): void => {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set(k, v); else next.delete(k);
    if (k !== "page") next.delete("page");
    router.replace(`/cases?${next.toString()}`);
  };
  const qs = sp.toString();
  const load = useCallback(() => { api<Page>(`cases?${qs}`).then((d) => { setData(d); setErr(""); }).catch((e) => setErr(errorText(e))); }, [qs]);
  useEffect(load, [load]);
  useEffect(() => { const t = setTimeout(() => { if ((sp.get("q") ?? "") !== q) set("q", q); }, 350); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = (data?.items ?? []).map((i) => ({ id: i.caseId, ...i }));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return (
    <div className="page">
      <h1>Complaints</h1>
      <div className="filters">
        <Search labelText="Search" placeholder="Case id, name or text" size="md" value={q} onChange={(e) => setQ(e.target.value)} />
        <Filter id="f-status" text="Status" value={sp.get("status") ?? ""} options={STATES} set={(v) => set("status", v)} />
        <Filter id="f-priority" text="Priority" value={sp.get("priority") ?? ""} options={["P1", "P2", "P3"]} set={(v) => set("priority", v)} />
        <Filter id="f-channel" text="Channel" value={sp.get("channel") ?? ""} options={CHANNELS} set={(v) => set("channel", v)} />
        <Filter id="f-sentiment" text="Sentiment" value={sp.get("sentiment") ?? ""} options={["negative", "neutral", "positive"]} set={(v) => set("sentiment", v)} />
        <Select id="f-vuln" labelText="Vulnerability" size="sm" value={sp.get("vulnerable") ?? ""} onChange={(e) => set("vulnerable", e.target.value)}>
          <SelectItem value="" text="All" /><SelectItem value="true" text="Vulnerable only" /><SelectItem value="false" text="Not vulnerable" />
        </Select>
        <Filter id="f-category" text="Category" value={sp.get("category") ?? ""} options={CATEGORIES} set={(v) => set("category", v)} />
      </div>
      {err && <p role="alert" className="muted">{err}</p>}
      <DataTable rows={rows} headers={HEADERS}>
        {({ rows: r, headers, getTableProps, getHeaderProps, getRowProps }) => (
          <TableContainer>
            <Table {...getTableProps()} size="md">
              <TableHead><TableRow>{headers.map((h) => { const { key, ...p } = getHeaderProps({ header: h }) as { key: string }; return <TableHeader key={key} {...p}>{h.header}</TableHeader>; })}</TableRow></TableHead>
              <TableBody>
                {r.map((row) => {
                  const c = byId.get(row.id);
                  if (!c) return null; // DataTable can render one frame with stale row ids after a filter change
                  const { key, ...rp } = getRowProps({ row }) as { key: string };
                  return (
                    <TableRow key={key} {...rp}>
                      <TableCell><Link href={`/cases/${c.caseId}`}>{c.caseId}</Link></TableCell>
                      <TableCell>{c.customerName}</TableCell>
                      <TableCell>{label(c.category)}</TableCell>
                      <TableCell>{c.priority ? <Tag type={c.priority === "P1" ? "red" : c.priority === "P2" ? "magenta" : "gray"} size="sm">{c.priority}</Tag> : "-"}</TableCell>
                      <TableCell>{c.sentiment ?? "-"}</TableCell>
                      <TableCell><Tag type={tone(c.state)} size="sm">{label(c.state)}</Tag></TableCell>
                      <TableCell>
                        {c.vulnerable && <Tag type="warm-gray" size="sm">Vulnerable</Tag>}
                        {c.legalThreat && <Tag type="red" size="sm">Legal</Tag>}
                        {(c.redressPence ?? 0) > 15000 && <Tag type="magenta" size="sm">&gt; £150</Tag>}
                      </TableCell>
                      <TableCell>{gbp(c.redressPence)}</TableCell>
                      <TableCell>{c.hoursToDeadline < 48 && c.state !== "closed" ? <Tag type="red" size="sm">{c.hoursToDeadline}h</Tag> : `${Math.round(c.hoursToDeadline)}h`}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DataTable>
      <Pagination page={page} pageSize={pageSize} pageSizes={[10, 25, 50, 100]} totalItems={data?.total ?? 0} onChange={(e: { page: number; pageSize: number }) => { const n = new URLSearchParams(sp.toString()); n.set("page", String(e.page)); n.set("pageSize", String(e.pageSize)); router.replace(`/cases?${n.toString()}`); }} />
    </div>
  );
}

export default function CasesPage(): ReactNode {
  return <Suspense fallback={<div className="page">Loading...</div>}><Cases /></Suspense>;
}
