import { requireMessagingOwner } from "@/lib/auth";
import { usageReport, per } from "@/lib/astra-usage-report";
import { salesChat } from "@/lib/astra-sales-links";
import { channelNames, type AstraChannel } from "@/lib/astra-policy";
import s from "./cost.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title:"Consumo y costos de Astra" };
const periods = [1,7,30,90];
const number = (v:number) => v.toLocaleString("es-PE");
const money = (n:number|null) => n===null ? "—" : n>0 && n<0.000001 ? "< US$0.000001" :
  "US$"+n.toLocaleString("es-PE",{minimumFractionDigits:2,maximumFractionDigits:n<0.01?8:4});
const date = (d:Date) => d.toLocaleString("es-PE",{timeZone:"America/Lima",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
const label = (c:string) => Object.hasOwn(channelNames,c) ? channelNames[c as AstraChannel] : c;

export default async function Consumption({searchParams}:{searchParams:Promise<{dias?:string;canal?:string;p?:string}>}) {
  await requireMessagingOwner();
  const q=await searchParams;
  const days=periods.includes(Number(q.dias))?Number(q.dias):30;
  const channel=typeof q.canal==="string" && Object.hasOwn(channelNames,q.canal)?q.canal:"";
  const page=/^[1-9]\d{0,5}$/.test(q.p??"")?Number(q.p):1;
  const r=await usageReport(days,channel,page);
  const url=(d=days,c=channel,p=1)=>"?dias="+d+"&canal="+c+"&p="+p;
  const pages=Math.max(1,Math.ceil(r.chats/30));
  const cards=[
    ["Costo de IA",money(r.cost+r.indexCost),channel?label(channel):"Incluye el índice del catálogo"],
    ["Por conversación",money(per(r.cost,r.chats)),number(r.chats)+" chats procesados"],
    ["Por venta de Astra",money(per(r.cost,r.paid)),number(r.paid)+" ventas pagadas"],
    ["Con asesoría",number(r.assisted),"Ventas pagadas por separado"],
  ];
  return <main className={s.board}>
    <nav><a href="/admin/mensajes/astra">← Centro de Astra</a><a href="/admin/mensajes/astra/ventas">Ver ventas →</a></nav>
    <h1>Consumo y costos de Astra</h1>
    <p>Importes estimados en USD · Hora de Lima {r.since && " · Medición desde el "+date(r.since)}</p>
    <div className={s.filters}>
      <div>{periods.map(d=><a key={d} href={url(d)} aria-current={days===d?"page":undefined}>{d===1?"Hoy":d+" días"}</a>)}</div>
      <div>{["",...Object.keys(channelNames)].map(c=><a key={c} href={url(days,c)} aria-current={channel===c?"page":undefined}>{c?label(c):"Todos"}</a>)}</div>
    </div>
    {r.pending>0 && <p role="status" className={s.warning}>Importes parciales. Hay {number(r.pending)} llamadas sin tarifa verificada o sin datos de uso. Se excluyen del importe.</p>}
    <div className={s.cards}>{cards.map(([name,value,hint])=><article key={name}>{name}<strong>{value}</strong><small>{hint}</small></article>)}</div>
    {!r.chats && <p className={s.empty}>Aún no hay conversaciones medidas en este período. Los costos se registran al procesar mensajes nuevos.</p>}
    {!!r.chats && <section><h2>Costos por canal</h2>
      <div className={s.scroll}><table><thead><tr>{["Canal","Chats","Costo IA","Por chat","Ventas Astra","Por venta","Asistidas"].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{r.channels.map(c=><tr key={c.channel}><th><a href={url(days,c.channel)}>{label(c.channel)}</a>
        <span className={s.track}><span style={{width:(r.cost?100*c.cost/r.cost:0)+"%"}}/></span></th>
        <td>{number(c.chats)}</td><td>{money(c.cost)}{c.pending?" *":""}</td><td>{money(per(c.cost,c.chats))}</td>
        <td>{c.paid}</td><td>{money(per(c.cost,c.paid))}</td><td>{c.assisted}</td></tr>)}</tbody></table></div>
      <p>Por venta = costo de IA de todos los chats del canal ÷ ventas de Astra pagadas en esos chats durante el período. Incluye abonos revisados. Excluye pruebas, anulaciones, compras directas y ventas asistidas.</p>
    </section>}
    <section><nav><h2>Consumo por modelo</h2>
      <a href={"/admin/mensajes/astra/consumo/llamadas"+url(days,channel)}>Ver todas las llamadas →</a></nav>
      {r.models.length?<div className={s.scroll}><table><thead><tr>{["Modelo","Llamadas","Tokens","En caché","Búsquedas web","Sin valorar","Costo IA"].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{r.models.map(m=><tr key={m.model}><th>{m.model}</th><td>{number(m.calls)}</td><td>{number(m.tokens)}</td><td>{number(m.cached)}</td>
        <td>{m.searches}</td><td>{m.pending}</td><td>{m.pending===m.calls?"—":money(m.cost)}</td></tr>)}</tbody></table></div>:<p>Sin llamadas registradas para este filtro.</p>}
      {!channel && <p>La actualización del índice del catálogo costó {money(r.indexCost)}. Se incluye en el total y se excluye de los promedios por chat y por venta.</p>}
    </section>
    {!!r.chats && <section><h2>Detalle por conversación</h2><p>De mayor a menor costo. Abre el chat para revisar la atención.</p>
      <div className={s.scroll}><table><thead><tr>{["Conversación","Última actividad","Turnos","Llamadas","Tokens","Ventas Astra","Asistidas","Costo IA"].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{r.details.map(c=>{
        const chat=salesChat({channel:c.channel,conversationId:c.conversationId!});
        return <tr key={chat.href}><th><a href={chat.href}>{chat.label}</a></th><td>{date(c.last)}</td><td>{c.turns}</td><td>{c.calls?
          <a href={"/admin/mensajes/astra/consumo/llamadas"+url(days,c.channel)+"&chat="+encodeURIComponent(c.conversationId!)}>{c.calls} · Ver detalle</a>:0}</td><td>{number(c.tokens)}</td>
          <td>{c.paid}</td><td>{c.assisted}</td><td>{c.pending && c.pending===c.calls?"—":money(c.cost)}{c.pending?" *":""}</td></tr>;
      })}</tbody></table></div>
      <nav>{page>1 && <a href={url(days,channel,Math.min(pages,page-1))}>← Anterior</a>}<span>Página {page} de {pages}</span>{page<pages && <a href={url(days,channel,page+1)}>Siguiente →</a>}</nav>
    </section>}
    <p>Se cuenta una vez cada chat por canal, incluso si Astra lo resolvió con reglas. Se estima el costo con los tokens informados por OpenAI. El asterisco indica datos incompletos. Las llamadas fallidas sin consumo informado se muestran sin importe.</p>
    <p>Solo incluye IA del proceso de atención de Astra. No incluye publicidad, tarifas de mensajería, personal, servidor ni impuestos.</p>
  </main>;
}
