"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import Link from "next/link";
import {ArrowUpRight,ChevronDown,ClipboardList,RefreshCw,Search,UserRound,X} from "lucide-react";
import {crmData,crmNote,crmSave} from "@/app/admin/mensajes/crm-actions";
import s from "./crm-desk.module.css";

type Chat={channel:string;conversationId:string};
type Data=Awaited<ReturnType<typeof crmData>>;
type Row=Data["orders"][number]|Data["tickets"][number];
const filters=["Pendientes","Abonos","Envíos","Por pagar","Preparar","En ruta","Posventa","Historial"];
const keys=["all","verify","shipping","pay","prepare","sent","service","history"];
const channelNames:Record<string,string>={WHATSAPP:"WhatsApp",WEB:"Chat Web",MESSENGER:"Messenger"};
const clean=(v:string)=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const date=new Intl.DateTimeFormat("es-PE",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"America/Lima"});
const priority=(row:Row)=>"info" in row&&row.info.urgent&&row.stage!=="history"?0:keys.indexOf(row.stage);
const matches=(row:Row,key:string)=>key==="chat" || (key==="all"?row.stage!=="history":key===row.stage);
function textFor(row:Row){
  return [row.client,row.owner,row.number,channelNames[row.channel],"info" in row?[row.info.code,row.info.receipt,row.info.category].join(" "):
    [row.name,row.phone,row.destination,...row.items.map(i=>i.name+" "+i.code)].join(" ")].join(" ");
}

export type CrmDeskActions = { open: () => void };
export function CrmDesk({chat,admin=false,hideTrigger=false,ref}:{
  chat?: Chat; admin?: boolean; hideTrigger?: boolean; ref?: Ref<CrmDeskActions>;
}){
  const modal=useRef<HTMLDialogElement>(null);
  const [data,setData]=useState<Data>();
  const [stage,setStage]=useState("all");
  const [search,setSearch]=useState("");
  const [channel,setChannel]=useState("");
  const [owner,setOwner]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [editing,setEditing]=useState("");
  const sequence=useRef(0);
  async function load(feedback=""){
    const id=++sequence.current;
    setBusy(true);setMessage(feedback);
    try{
      const result=await crmData(chat);
      if(id===sequence.current)setData(result);
    }catch{if(id===sequence.current){setData(undefined);setMessage("No se pudo cargar la ficha. Revisa tu acceso y actualiza.");}}
    finally{if(id===sequence.current)setBusy(false);}
  }
  const rows:Row[]=data?[...data.orders,...data.tickets]:[];
  const filtered=rows.filter(r=>(!channel||channel===r.channel)&&(!owner||owner===r.owner)&&
    clean(search.trim()).split(/\s+/).every(word=>clean(textFor(r)).includes(word)));
  const visible=filtered.filter(r=>matches(r,stage)).sort((a,b)=>priority(a)-priority(b)||(a.stage==="history"?b.at-a.at:a.at-b.at));
  const open=()=>{
    if(busy)return;
    setSearch("");setChannel("");setOwner("");setStage(chat?"chat":"all");setData(undefined);setEditing("");
    modal.current?.showModal();void load();
  };
  useImperativeHandle(ref, () => ({ open }));
  async function save(row:Row,form:FormData){
    if(busy)return;
    const base={id:row.id,channel:row.channel,conversationId:row.conversationId};
    setBusy(true);
    try{
      const error=await crmSave("info" in row?{...base,kind:"case",previous:row.action,previousNote:row.note,stage:form.get("stage"),body:form.get("body")}:
        {...base,kind:"buyer",version:row.version,name:form.get("name"),phone:form.get("phone"),address:form.get("address")});
      if(error){setMessage(error);return;}
      setEditing("");await load("Cambios guardados.");
    }catch{setMessage("No se pudo comprobar el guardado. Actualiza antes de reintentar.");}
    finally{setBusy(false);}
  }
  const close=()=>modal.current?.close();
  return <>
    {!hideTrigger && <button className={s.trigger} type="button" onClick={open}>{chat?<UserRound size={16}/>:<ClipboardList size={16}/>}
      {chat?"Ficha":admin?"Gestión comercial":"Por atender"}</button>}
    <dialog ref={modal} className={s.desk} aria-label={chat?"Ficha del chat":"Gestión comercial"} onClose={()=>{sequence.current++;setBusy(false);setData(undefined);}}>
      <header>
        <div><small>{chat?channelNames[chat.channel]:admin?"Equipo comercial":"Mi bandeja"}</small>
          <h2>{chat?"Pedidos y posventa":admin?"Gestión comercial":"Por atender"}</h2></div>
        <button type="button" aria-label="Actualizar lista" disabled={busy||!!editing} onClick={()=>void load()}><RefreshCw size={17}/></button>
        <button type="button" aria-label="Cerrar ficha" onClick={close}><X size={20}/></button>
      </header>
      {!chat&&<>
        <div className={s.tools}>
          <label><Search size={18}/><input type="search" aria-label="Buscar pedidos y clientes" placeholder="Cliente, pedido o producto" value={search} onChange={e=>setSearch(e.target.value)}/></label>
          <select className={s.mobileFilter} aria-label="Filtrar por estado" value={stage} onChange={e=>setStage(e.target.value)}>
            {keys.map((key,i)=><option key={key} value={key}>{filters[i]} ({filtered.filter(r=>matches(r,key)).length})</option>)}
          </select>
          <select aria-label="Filtrar por canal" value={channel} onChange={e=>setChannel(e.target.value)}>
            <option value="">Todos los canales</option>{Object.entries(channelNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select>
          {admin&&<select aria-label="Filtrar por responsable" value={owner} onChange={e=>setOwner(e.target.value)}>
            <option value="">Todo el equipo</option>{[...new Set(rows.map(r=>r.owner))].sort().map(x=><option key={x}>{x}</option>)}
          </select>}
        </div>
        <nav className={s.filters} aria-label="Estado del trabajo">{keys.map((key,i)=>
          <button type="button" key={key} aria-pressed={stage===key} onClick={()=>setStage(key)}>{filters[i]} <b>{filtered.filter(r=>matches(r,key)).length}</b></button>)}</nav>
      </>}
      {message&&<p role="status" className={s.notice}>{message}</p>}
      <section className={s.list} aria-busy={busy} key={stage+search+channel+owner}>
        {busy&&!data&&<p role="status">Consultando pedidos…</p>}
        {data&&!visible.length&&<p>{chat?"Todavía no hay pedidos ni casos de posventa vinculados a este chat.":"No hay casos con estos filtros."}</p>}
        {visible.map(row=>{
          const ticket="info" in row;
          const urgent=ticket&&row.info.urgent&&row.stage!=="history";
          const target=row.href;
          return <article key={row.id}>
            <div className={s.top}>
              <span className={s.pill} data-tone={urgent?"urgent":row.stage}>{urgent?"Prioritario · ":""}{row.action}</span>
              <time>{date.format(row.at)}</time>
            </div>
            <div className={s.top}><strong>{ticket?row.client:row.name||row.client}</strong>
              {!ticket&&<strong>{row.quote?"Subtotal ":""}S/ {row.total}</strong>}</div>
            <div className={s.by}>{row.number} · {channelNames[row.channel]} · {row.owner}</div>
            <p>{ticket?row.info.code+" · "+row.info.category:
              [row.delivery,row.destination,row.items.map(i=>i.quantity+" × "+i.code).join(", ")].filter(Boolean).join(" · ")}</p>
            {!ticket&&row.notice&&!row.paid&&<strong className={s.warning}>Abono reportado. Evita cobrar de nuevo.</strong>}
            <div className={s.line}>
              <details>
                <summary><ChevronDown size={15}/> Detalles</summary>
                {ticket?<><p>{row.info.fault}</p><p>Referencia {row.info.receipt} · {row.info.verified?"Compra verificada":"Verificar compra"}</p>
                  {row.note&&<p>Nota interna · {row.note}</p>}</>:<>
                  {row.items.map((i,n)=><p key={n}>{i.quantity} × {i.name} ({i.code})</p>)}
                  <p>{row.mine?row.phone||"Falta celular":"Toma el chat para ver los datos de entrega."}{row.address?" · "+row.address:""}</p>
                  {row.dni && <p>DNI de quien recoge · {row.dni}</p>}
                  {row.quote?<p>Falta cotizar el envío.</p>:row.freight>0&&<p>Envío incluido · S/ {(row.freight/100).toFixed(2)}</p>}
                  {row.paid&&<p>Pago confirmado</p>}
                </>}
              </details>
              {!chat?<Link className={s.cta} href={target} prefetch={false} onClick={close}>Abrir chat <ArrowUpRight size={16}/></Link>:
                ((ticket?row.mine:row.editable)&&!editing&&<button type="button" onClick={()=>{setMessage("");setEditing(row.id);}}>
                  {ticket?"Actualizar caso":"Datos del pedido"}</button>)}
            </div>
            {editing===row.id&&<form onSubmit={e=>{e.preventDefault();void save(row,new FormData(e.currentTarget));}}>
              {ticket?<><label>Estado interno<select name="stage" defaultValue={row.action==="Revisar solicitud"?"En revisión":row.action}>
                {["En revisión","Esperando al cliente","Evaluación técnica","Resuelto"].map(x=><option key={x}>{x}</option>)}</select></label>
                <label>Acción realizada o pendiente<textarea name="body" required minLength={3} maxLength={600} defaultValue={row.note}/></label>
                <small>Solo para el equipo. No envía mensajes ni autoriza cambios.</small></>:<>
                <label>Nombre del comprador<input name="name" required minLength={2} maxLength={180} defaultValue={row.name}/></label>
                <label>Celular<input name="phone" type="tel" placeholder="9 dígitos" defaultValue={row.phone}/></label>
                <label>Dirección o agencia<textarea name="address" maxLength={350} defaultValue={row.address}/></label>
                <small>Solo actualiza este pedido. El precio y el tipo de entrega se conservan.</small></>}
              <div className={s.top}><button type="button" disabled={busy} onClick={()=>setEditing("")}>Cancelar</button>
                <button type="submit" disabled={busy} className={s.cta}>Guardar</button></div>
            </form>}
          </article>;
        })}
      </section>
      <footer>{chat?"Historial de esta conversación": "Pedidos activos y últimos 90 días · Posventa web"} · {visible.length} {visible.length===1?"registro":"registros"}</footer>
    </dialog>
  </>;
}

export function PrivateNote({chat,contactId}:{chat:Chat;contactId:string}){
  const [body,setBody]=useState("");
  const [previous,setPrevious]=useState<string>();
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  const key="customer_note_"+contactId;
  const {channel,conversationId}=chat;
  useEffect(()=>{
    let live=true;
    crmNote({channel,conversationId}).then(value=>{
      if(!live)return;
      setPrevious(value);setBody(value);
      try{
        const local=localStorage.getItem(key);
        if(local&&!value){setBody(local);setMsg("Nota local anterior. Guárdala para verla en otros equipos.");}
      }catch{}
    }).catch(()=>{if(live)setMsg("No se pudo cargar la nota. Vuelve a abrir el chat.");});
    return ()=>{live=false;};
  },[channel,conversationId,key]);
  async function save(){
    setBusy(true);
    try{
      const error=await crmSave({...chat,kind:"note",body,previous});
      if(!error){setPrevious(body.trim());setBody(body.trim());try{if(localStorage.getItem(key)?.trim()===body.trim())localStorage.removeItem(key);}catch{}}
      setMsg(error||"Guardada en tu cuenta");
    }catch{setMsg("No se pudo comprobar el guardado.");}finally{setBusy(false);}
  }
  return <div className="panel-section"><label>Mi nota privada<textarea className={s.note} disabled={busy||previous===undefined} maxLength={4000}
    value={body} onChange={e=>{setBody(e.target.value);setMsg("");}} placeholder="Qué falta para cerrar…"/></label>
    <div className={s.top}><small role="status">{msg}</small><button type="button" className="button button-primary" disabled={busy||previous===undefined||body===previous} onClick={()=>void save()}>Guardar nota</button></div></div>;
}
