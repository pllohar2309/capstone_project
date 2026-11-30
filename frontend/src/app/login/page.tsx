"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, InlineNotification, Select, SelectItem, Tile } from "@carbon/react";
import { api } from "@/lib/client";

interface Persona { id: string; name: string; role: string; ceilingPence: number | null }

export default function LoginPage(): ReactNode {
  const router = useRouter();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ personas: Persona[] }>("auth/personas").then((d) => { setPersonas(d.personas); setId(d.personas[0]?.id ?? ""); }).catch(() => setError("The backend is not reachable."));
  }, []);

  const login = async (): Promise<void> => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/session/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "workbench" }, body: JSON.stringify({ personaId: id }) });
    if (res.ok) { router.replace("/"); router.refresh(); } else { setError("Sign-in failed."); setBusy(false); }
  };

  return (
    <main style={{ maxWidth: 520, margin: "10vh auto", padding: 16 }}>
      <Tile>
        <h2>Clearview Complaints Workbench</h2>
        <p className="muted" style={{ margin: "8px 0 24px" }}>Development sign-in. Production uses OpenID Connect / SAML (deferred). Pick a reviewer persona; the role and approval ceiling are enforced by the server.</p>
        <Select id="persona" labelText="Reviewer persona" value={id} onChange={(e) => setId(e.target.value)}>
          {personas.map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name}${p.ceilingPence === null ? " - unlimited" : ` - up to £${p.ceilingPence / 100}`}`} />
          ))}
        </Select>
        {error && <InlineNotification kind="error" title="Error" subtitle={error} hideCloseButton style={{ marginTop: 16 }} />}
        <Button style={{ marginTop: 24 }} onClick={login} disabled={busy || !id}>Sign in</Button>
      </Tile>
    </main>
  );
}
