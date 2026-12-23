import Link from "next/link";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { AdvisorTools } from "@/components/admin/messages/AdvisorTools";
import { AdvisorMessageChannelNav } from "@/components/advisor/advisor-message-channel-nav";
import { loadQueue } from "../admin/commercial-home";
import { CommercialQueue } from "../admin/commercial-queue";
import s from "../admin/commercial.module.css";

export default async function AdvisorIndexPage() {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) return null;
  const queue = await loadQueue().catch((error:unknown)=>{
    console.error("No se pudo cargar Mi día",error instanceof Error ? error.name : "CRM");
    return null;
  });
  return <div className="advisor-day">
    <header className="advisor-day-head">
      <div><small>Atención comercial · {session.name}</small><h1>Mi día</h1></div>
      <AdvisorTools day/>
    </header>
    <AdvisorMessageChannelNav compactTitle/>
    {queue ? <div className={s.home}><CommercialQueue {...queue} advisor/></div> :
      <p role="alert">No se pudieron cargar los pendientes. <a href="/asesor">Reintentar</a> · <Link href="/asesor/mensajes">Abrir mensajes</Link></p>}
  </div>;
}
