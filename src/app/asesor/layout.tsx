import { UnreadCountsProvider } from "@/components/admin/messages/use-unread-counts";
import type { Metadata, Viewport } from "next";
import { BadgeCheck } from "lucide-react";
import { requireAdvisor } from "@/lib/auth";
import { BrandLogo } from "@/components/brand/brand-logo";
import { ForcePasswordChange } from "@/components/admin/force-password-change";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { SidebarToggle } from "@/components/admin/sidebar-toggle";
import { DarkModeToggle } from "@/components/admin/dark-mode-toggle";
import { LogoutButton } from "@/components/admin/logout-button";
import { AdvisorNav } from "@/components/advisor/advisor-nav";

import { AdvisorViewport } from "@/components/advisor/advisor-viewport";
import "./advisor-mobile.css";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  title: "Panel asesor",
  robots: { index: false, follow: false },
};

export default async function AdvisorLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await requireAdvisor();

  if (session.requirePasswordChange) {
    return (
      <main className="admin-shell" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", padding: "20px", background: "#f8fafc" }}>
        <ForcePasswordChange returnTo="/asesor" />
      </main>
    );
  }

  return (
    <UnreadCountsProvider key={session.userId}>
      <main className="admin-shell advisor-shell">
        <AdvisorViewport />
        <a className="admin-skip-link" href="#advisor-main-content">Ir al contenido principal</a>
        <AdminSidebar mobileLabel="Asesor" variant="advisor">
          <div className="admin-sidebar-brand">
            <div className="brand-logo-container"><BrandLogo href="/asesor" priority size="sm" /></div>
            <div className="admin-sidebar-controls">
              <SidebarToggle />
              <div className="admin-sidebar-utilities"><DarkModeToggle /><LogoutButton /></div>
            </div>
          </div>
          <div className="admin-profile-card">
            <span className="admin-profile-badge"><BadgeCheck size={18} /></span>
            <div className="admin-profile-body"><div className="stack-xs"><p className="eyebrow">Atención comercial</p><h2>{session.name}</h2></div></div>
          </div>
          <AdvisorNav />
        </AdminSidebar>
        <section className="admin-content" id="advisor-main-content" tabIndex={-1}>{children}</section>
      </main>
    </UnreadCountsProvider>
  );
}
