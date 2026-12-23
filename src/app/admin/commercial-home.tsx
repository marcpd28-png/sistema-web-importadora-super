import Link from "next/link";
import { crmData } from "./mensajes/crm-actions";
import { CommercialQueue } from "./commercial-queue";
import { MessageCircle, ChartNoAxesCombined, Bot, Boxes, ClipboardList } from "lucide-react";
import styles from "./commercial.module.css";

export async function loadQueue() {
  const {orders,tickets} = await crmData();
  const rows = [...orders,...tickets].filter(r=>r.stage !== "history").map(r=>({
    id:r.id, number:r.number, channel:r.channel, owner:r.owner, href:r.href, mine:r.mine,
    stage:r.stage, at:r.at, action:r.action, client: "info" in r ? r.client : r.name || r.client,
    urgent:"info" in r && r.info.urgent,
    summary:"info" in r ? r.info.category : r.items.map(item=>item.name).join(" · "),
    amount:"info" in r ? "" : (r.quote?"Subtotal ":"")+"S/ "+r.total,
  }));
  return {rows,updated:Date.now()};
}

export type QueueRow = Awaited<ReturnType<typeof loadQueue>>["rows"][number];

export async function CommercialHome(){
  const rows=await loadQueue().catch((error:unknown)=>{
    console.error("Error al cargar el inicio comercial",error instanceof Error ? error.name : "CRM");
    return null;
  });
  return <div className={styles.home}>
    <header className={styles.head}>
      <div><small>Administración · Importaciones Super</small><h1>Inicio comercial</h1></div>
      <Link className={styles.primary} href="/admin/mensajes"><MessageCircle size={18}/>Abrir mensajes</Link>
    </header>
    {rows ? <CommercialQueue {...rows}/> :
      <p role="alert">No se pudo cargar la lista de pendientes. <a href="/admin">Volver a intentar</a></p>}
    <nav aria-label="Accesos de administración" className={styles.shortcuts}>
      <Link href="/admin/orders"><ClipboardList/>Todos los pedidos</Link>
      <Link href="/admin/products"><Boxes/>Productos</Link>
      <Link href="/admin/mensajes/astra"><Bot/>Entrenar Superbot</Link>
      <Link href="/admin?view=reportes"><ChartNoAxesCombined/>Reportes y gráficos</Link>
    </nav>
  </div>;
}
