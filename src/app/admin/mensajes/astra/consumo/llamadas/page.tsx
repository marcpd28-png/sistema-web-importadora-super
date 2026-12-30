import { requireMessagingOwner } from "@/lib/auth";
import { usageLines } from "@/lib/astra-usage-report";
import { channelNames } from "@/lib/astra-policy";
import { salesChat } from "@/lib/astra-sales-links";
import s from "../cost.module.css";

export const dynamic = "force-dynamic";
export const metadata = {title:"Detalle de llamadas de Astra"};
const operations:Record<string,string>={
  store_category:"Interpretar la consulta",catalog_matches:"Comparar fichas",image:"Analizar imagen",
  reply:"Redactar respuesta",detail:"Identificar característica",facts:"Verificar ficha técnica",
  tools:"Consultar herramientas",audio:"Transcribir audio",intent:"Detectar intención",
  embedding:"Buscar por similitud",index:"Indexar catálogo",
};
const root="/admin/mensajes/astra/consumo";
const money=(value:number|null)=>value===null?"Sin valorar":"US$"+value.toLocaleString("es-PE",{minimumFractionDigits:2,maximumFractionDigits:8});
const stamp = new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
const count=(n:number)=>n.toLocaleString("es-PE");

type Filter = {dias?:string;canal?:string;chat?:string;p?:string};
export default async function Calls({searchParams}:{searchParams:Promise<Filter>}) {
  await requireMessagingOwner();
  const q=await searchParams;
  const days=[1,7,30,90].includes(Number(q.dias))?Number(q.dias):30;
  const channel=typeof q.canal==="string" && Object.hasOwn(channelNames,q.canal)?q.canal:"";
  const chat=channel && typeof q.chat==="string" && q.chat.length<=200?q.chat:"";
  const page=/^[1-9]\d{0,5}$/.test(q.p??"")?Number(q.p):1;
  const report=await usageLines(days,channel,chat,page);
  const name=chat?salesChat({channel,conversationId:chat}).label:channelNames[channel as keyof typeof channelNames]??"Todos los canales";
  const pages=Math.max(1,Math.ceil(report.calls/40));
  const url=(p:number)=>"?"+new URLSearchParams({canal:channel,dias:String(days),chat,p:String(p)});
  return <main className={s.board}>
    <nav><a href={root+"?dias="+days+"&canal="+channel}>← Consumo de Astra</a>
      {chat && <a href={salesChat({channel,conversationId:chat}).href}>Abrir conversación →</a>}</nav>
    <h1>Detalle de llamadas a la IA</h1>
    <p>{name} · {days===1?"Hoy":days+" días"} · Hora de Lima · Más recientes primero</p>
    <div className={s.cards}>
      <article>Costo estimado<strong>{money(report.cost)}</strong><small>Solo llamadas valoradas</small></article>
      <article>Llamadas<strong>{count(report.calls)}</strong><small>Incluye reintentos</small></article>
      <article>Sin valorar<strong>{count(report.pending)}</strong><small>Sin uso o tarifa disponible</small></article>
    </div>
    <section>
      <h2>Operaciones de Astra</h2>
      <p>El código de turno agrupa las llamadas del mismo mensaje. La entrada incluye los tokens en caché. Los registros antiguos pueden carecer de turno, duración y estado.</p>
      {report.rows.length?<div className={s.scroll}><table>
        <thead><tr>{["Fecha y hora","Operación","Costo","Conversación","Turno","Estado","Tiempo","Modelo","Entrada","En caché","Salida","Búsquedas web"].map(x=><th key={x}>{x}</th>)}</tr></thead>
        <tbody>{report.rows.map(r=>{
          const ref=r.conversationId ? salesChat({channel:r.channel,conversationId:r.conversationId}):null;
          return <tr key={r.id}>
            <th>{stamp.format(r.createdAt)}</th>
            <td>{operations[r.operation]??r.operation}</td><td><b>{money(r.cost)}</b></td>
            <td>{ref?<a href={ref.href}>{ref.label}</a>:"Catálogo"}</td>
            <td>{r.turnKey?<>{r.turnKey.slice(-10)}<small>{r.turnCalls} {r.turnCalls===1?"llamada":"llamadas"}</small></>:"—"}</td>
            <td>{r.httpStatus===null?"—":r.httpStatus===0?"Sin respuesta":"HTTP "+r.httpStatus}</td>
            <td>{r.durationMs===null?"—":count(r.durationMs)+" ms"}</td>
            <td>{r.model}</td><td>{count(r.inputTokens)}</td><td>{count(r.cachedTokens)}</td>
            <td>{count(r.outputTokens)}</td><td>{r.searches}</td>
          </tr>;
        })}</tbody></table></div>:<p>No hay llamadas en esta página.</p>}
      <nav>{page>1 && <a href={url(Math.min(page-1,pages))}>← Anterior</a>}<span>Página {page} de {pages}</span>
        {page<pages && <a href={url(page+1)}>Siguiente →</a>}</nav>
    </section>
  </main>;
}
