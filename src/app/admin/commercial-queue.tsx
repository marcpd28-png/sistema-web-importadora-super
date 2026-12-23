"use client";

import Link from "next/link";
import {useRouter} from "next/navigation";
import {useState,useTransition} from "react";
import {ArrowUpRight, RefreshCw, Wallet, Truck, Headset, ShoppingBag} from "lucide-react";
import type {QueueRow} from "./commercial-home";
import s from "./commercial.module.css";

const channels = [["WEB","Chat Web"],["MESSENGER","Messenger"],["WHATSAPP","WhatsApp"]];
const cards = [
  {key:"orders",title:"Pedidos activos",hint:"Ventas por chat",icon:ShoppingBag},
  {key:"verify",title:"Revisar abonos",hint:"Avisos y comprobantes",icon:Wallet},
  {key:"shipping",title:"Envíos",hint:"Cotizar o coordinar",icon:Truck},
  {key:"service",title:"Posventa",hint:"Solicitudes web",icon:Headset},
];
const order=["verify","shipping","pay","prepare","sent","service"];
const rank=(r:QueueRow)=>r.urgent?-1:order.indexOf(r.stage);
const matches=(r:QueueRow,k:string)=> k==="all" || (k==="orders"?r.stage!=="service":r.stage===k);
const time=new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",hour:"2-digit",minute:"2-digit",hour12:false});
const day=new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",month:"short",day:"numeric"});

export function CommercialQueue({rows,updated,advisor=false}:{rows:QueueRow[];updated:number;advisor?:boolean}){
  const router=useRouter();
  const [pending,start]=useTransition();
  const [owner,setOwner]=useState("");
  const [channel,setChannel]=useState("");
  const [stage,setStage]=useState("all");
  const [limit,setLimit]=useState(6);
  const responsibility=(r:QueueRow)=>advisor?(r.mine?"Mis chats":"Sin asignar"):r.owner;
  const team=[...new Set(rows.map(responsibility))].sort();
  const selected=team.includes(owner)?owner:"";
  const assigned=rows.filter(r=>!selected||responsibility(r)===selected);
  const filtered=assigned.filter(r=>!channel||r.channel===channel);
  const group=assigned.filter(r=>matches(r,stage));
  const shown=group.filter(r=>!channel||r.channel===channel).sort((a,b)=>rank(a)-rank(b)||a.at-b.at);
  function reset(){setOwner("");setStage("all");setChannel("");setLimit(6)}
  return <>
    <div className={s.tools}>
      <select aria-label="Responsable" value={selected} onChange={e=>{setOwner(e.target.value);setLimit(6)}}>
        <option value="">{advisor?"Todos los chats":"Todo el equipo"}</option>{team.map(x=><option key={x}>{x}</option>)}
      </select>
      <select className={s.channel} aria-label="Canal" value={channel} onChange={e=>{setChannel(e.target.value);setLimit(6)}}>
        <option value="">Todos los canales</option>{channels.map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      <button disabled={pending} onClick={()=>start(()=>router.refresh())}><RefreshCw size={15}/>{pending?"Actualizando…":"Actualizar · "+time.format(updated)}</button>
    </div>
    <div className={s.cards}>{cards.map(({key,title,hint,icon:Icon})=>
      <button key={key} aria-pressed={stage===key} onClick={()=>{setStage(stage===key?"all":key);setLimit(6)}}>
        <span><Icon size={19}/>{title}</span>
        <strong>{filtered.filter(r=>matches(r,key)).length}</strong>
        <small>{key==="orders"&&channel?"Canal seleccionado":hint}</small>
      </button>)}</div>
    <p className={s.caption}>{advisor?"Selecciona un pendiente para abrir su chat.":"Los pedidos por chat incluyen abonos y envíos. La posventa se cuenta aparte."}</p>
    <div className={s.workspace}>
      <section className={s.queue}>
        <div className={s.title}>
          <h2 aria-live="polite">{cards.find(c=>c.key===stage)?.title||"Por atender"} · {shown.length}</h2>
          {(stage!=="all"||channel||selected)&&<button onClick={reset}>Quitar filtros</button>}
        </div>
        {!shown.length&&<p className={s.empty}>No hay pendientes para esta selección.</p>}
        {shown.slice(0,limit).map(r=><Link key={r.id} href={r.href} prefetch={false} className={s.row}>
          <div><b>{r.client}</b><small>{r.summary||r.number}</small>
            <small>{channels.find(([id])=>id===r.channel)?.[1]} · {r.owner} · {day.format(r.at)}</small></div>
          <div><span data-stage={r.urgent?"urgent":r.stage}>{r.urgent?"Prioritario · ":""}{r.action}</span>
            {r.amount&&<b>{r.amount}</b>}</div>
          <ArrowUpRight size={18} aria-label="Abrir conversación"/>
        </Link>)}
        {shown.length>limit&&<button className={s.more} onClick={()=>setLimit(limit+10)}>Ver más ({shown.length-limit})</button>}
      </section>
      <aside className={s.side}>
        <section><h2>Por canal</h2>
          {channels.map(([id,name])=>{
            const count=group.filter(r=>r.channel===id).length;
            return <button key={id} aria-pressed={id===channel} onClick={()=>{setChannel(channel===id?"":id);setLimit(6)}}>
              <span>{name}<b>{count}</b></span><i><i style={{width:100*count/(group.length||1)+"%"}}/></i></button>
          })}
        </section>
        {advisor?<section><h2>Accesos rápidos</h2>
          {shown[0]&&<Link href={shown[0].href} prefetch={false}>Abrir primer pendiente <ArrowUpRight size={16}/></Link>}
          <Link href="/asesor/catalogo">Buscar productos <ArrowUpRight size={16}/></Link>
          <Link href="/asesor/cotizaciones">Mis cotizaciones <ArrowUpRight size={16}/></Link>
        </section>:<section><h2>Superbot</h2>
          <Link href="/admin/mensajes/astra/calidad">Monitor de calidad <ArrowUpRight size={16}/></Link>
          <Link href="/admin/mensajes/correcciones">Revisar correcciones <ArrowUpRight size={16}/></Link>
          <Link href="/admin/mensajes/astra/ventas">Ventas por chat <ArrowUpRight size={16}/></Link>
        </section>}
      </aside>
    </div>
  </>;
}
