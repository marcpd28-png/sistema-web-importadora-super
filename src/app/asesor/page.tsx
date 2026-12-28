import Link from "next/link";
import { Suspense } from "react";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { advisorMobileDayHref } from "@/lib/advisor-navigation";
import { AdvisorTools } from "@/components/admin/messages/AdvisorTools";
import { AdvisorDayEntry } from "@/components/advisor/advisor-day-entry";
import { AdvisorMessageChannelNav } from "@/components/advisor/advisor-message-channel-nav";
import { loadQueue } from "../admin/commercial-home";
import { CommercialQueue } from "../admin/commercial-queue";
import s from "../admin/commercial.module.css";

async function AdvisorCommercialSummary({ showDay }: { showDay: boolean }) {
  const queue = await loadQueue().catch((error: unknown) => {
    console.error("No se pudo cargar Mi día", error instanceof Error ? error.name : "CRM");
    return null;
  });
  return queue ? <div className={s.home}><CommercialQueue {...queue} advisor /></div> :
    <p role="alert">No se pudieron cargar los pendientes. <a href={showDay ? advisorMobileDayHref : "/asesor"}>Reintentar</a> · <Link href="/asesor/mensajes">Abrir mensajes</Link></p>;
}

export default async function AdvisorIndexPage({ searchParams }: {
  searchParams: Promise<{ vista?: string }>;
}) {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) return null;
  const showDay = (await searchParams).vista === "dia";

  return <div className="advisor-day">
    <AdvisorDayEntry showDay={showDay} dashboard={<>
      <header className="advisor-day-head">
        <div><small>Atención comercial · {session.name}</small><h1>Mi día</h1></div>
        <AdvisorTools day />
      </header>
      <AdvisorMessageChannelNav compactTitle />
    </>}>
      <Suspense fallback={<p role="status">Cargando resumen comercial…</p>}>
        <AdvisorCommercialSummary showDay={showDay} />
      </Suspense>
    </AdvisorDayEntry>
  </div>;
}
