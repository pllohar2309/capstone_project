"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Header, HeaderGlobalAction, HeaderGlobalBar, HeaderName, HeaderNavigation, HeaderMenuItem, Tag } from "@carbon/react";
import { Logout } from "@carbon/icons-react";
import { api, label } from "@/lib/client";

interface Me { user: { userId: string; name: string; role: string } }

export function Shell({ children }: { children: ReactNode }): ReactNode {
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me["user"] | null>(null);
  useEffect(() => { api<Me>("auth/me").then((d) => setMe(d.user)).catch(() => undefined); }, []);

  const logout = async (): Promise<void> => {
    await fetch("/api/session/logout", { method: "POST", headers: { "x-requested-with": "workbench" } });
    router.replace("/login");
    router.refresh();
  };
  const item = (href: string, text: string): ReactNode => (
    <HeaderMenuItem as={Link} href={href} isCurrentPage={href === "/" ? path === "/" : path.startsWith(href)}>{text}</HeaderMenuItem>
  );
  return (
    <>
      <Header aria-label="Clearview Complaints Workbench">
        <HeaderName as={Link} href="/" prefix="Clearview">Complaints Workbench</HeaderName>
        <HeaderNavigation aria-label="Sections">
          {item("/", "Dashboard")}
          {item("/cases", "Complaints")}
          {item("/queue", "Review queue")}
          {item("/audit", "Audit & MCP")}
        </HeaderNavigation>
        <HeaderGlobalBar>
          {me && <Tag type="blue" style={{ alignSelf: "center" }}>{me.name} - {label(me.role)}</Tag>}
          <HeaderGlobalAction aria-label="Sign out" tooltipAlignment="end" onClick={logout}><Logout size={20} /></HeaderGlobalAction>
        </HeaderGlobalBar>
      </Header>
      <main style={{ paddingTop: 48 }}>{children}</main>
    </>
  );
}
