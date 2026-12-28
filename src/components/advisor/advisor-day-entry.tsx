"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, MessagesSquare } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { AdvisorTools } from "@/components/admin/messages/AdvisorTools";
import { useAdminMobile } from "@/components/admin/use-admin-mobile";

export function AdvisorDayEntry({ showDay, dashboard, children }: {
  showDay: boolean;
  dashboard: ReactNode;
  children: ReactNode;
}) {
  const mobile = useAdminMobile();
  const router = useRouter();
  const [summaryOpened, setSummaryOpened] = useState(false);

  useEffect(() => {
    if (mobile && !showDay) router.replace("/asesor/mensajes", { scroll: false });
  }, [mobile, router, showDay]);

  return (
    <>
      {!mobile && <div className="advisor-entry-desktop">{dashboard}{children}</div>}
      <section className="advisor-entry-mobile" aria-label={showDay ? "Mi día" : "Abrir mensajes"}>
        {showDay && <h1>Mi día</h1>}
        <Link href="/asesor/mensajes" className="advisor-entry-primary">
          <MessagesSquare size={21} aria-hidden="true" />
          <span>Abrir mensajes</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        {showDay && mobile && <>
          <AdvisorTools day />
          <details className="advisor-entry-summary" onToggle={event => {
            if (event.currentTarget.open) setSummaryOpened(true);
          }}>
            <summary>Resumen comercial</summary>
            {summaryOpened && children}
          </details>
        </>}
      </section>
    </>
  );
}
