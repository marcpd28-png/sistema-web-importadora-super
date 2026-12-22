"use client";
import {useState,useEffect} from "react";
import {Plus,Search,Trash2,LockKeyhole,ArrowUpRight} from "lucide-react";
import {words,initialTraining,type Policy,type Training,type AstraChannel} from "@/lib/astra-policy";
import {limaDay} from "@/lib/astra-training";
import {automaticReplies} from "@/lib/astra-training";
import s from "./AstraStudio.module.css";
import inventory from "@/lib/astra-rule-index.json";

export async function trainingRequest(data:object){
  const res=await fetch("/api/admin/astra-policy",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),cache:"no-store"});
  const body=await res.json();
  if(!res.ok)throw new Error(body.error||"No se pudo completar la operación.");
  return body;
}

type Props={p:Policy;channel:AstraChannel;update:(changes:Partial<Policy>)=>void};
export function Strategy({p,channel,update}:Props){
  const cfg=p.training??initialTraining;
  return <section className={s.card}><h2>Estrategia comercial</h2>
    <p>Elige el siguiente paso al cotizar un producto individual. Las consultas técnicas y la confirmación de pedidos tienen su propio flujo.</p>
    <label>Cierre de cotización<select value={cfg.closing} onChange={e=>update({training:{...cfg,closing:e.target.value as Training["closing"]}})}>
      <option value="auto">Según la conversación</option><option value="quantity">Preguntar la cantidad</option><option value="interest">Confirmar interés por el modelo</option>
    </select></label>
    {channel!=="WEB" && <><label>Si el cliente dice «está caro» en el carrito<select value={cfg.objection} onChange={e=>update({training:{...cfg,objection:e.target.value as Training["objection"]}})}>
      <option value="auto">Según la conversación</option><option value="compare">Comparar con una opción más económica</option><option value="budget">Consultar su presupuesto</option><option value="published">Reiterar precios y preguntar cantidad</option>
    </select></label><p>Para un modelo identificado. Las solicitudes explícitas de rebaja mantienen el precio fijo.</p></>}
    <div className={s.guard}><LockKeyhole size={16}/> Precios publicados y mayorista desde 3 según ficha. El equipo cotiza el envío y el cajón, y verifica los abonos.</div>
  </section>;
}
type Campaign=Training["campaigns"][number];
type Product={code:string;name:string;stockUnits:number;unitPrice:string};
function ProductPicker({channel,c,change}:{channel:AstraChannel;c:Campaign;change:(part:Partial<Campaign>)=>void}){
  const [q,setQ]=useState("");
  const [results,setResults]=useState<Product[]>();
  const [error,setError]=useState("");
  useEffect(()=>{
    if(q.trim().length<2)return;
    let active=true;
    const timer=setTimeout(()=>trainingRequest({action:"products",channel,query:q.trim()})
      .then(data=>{if(active)setResults(data.items);}).catch(e=>{if(active)setError(e.message);}),400);
    return ()=>{active=false;clearTimeout(timer);};
  },[channel,q]);
  return <>
    <label>Productos prioritarios · {c.codes.length}/30<input type="search" value={q} maxLength={60} placeholder="Buscar por nombre o código" onChange={e=>{setResults(undefined);setError("");setQ(e.target.value);}}/></label>
    {error && <p role="alert">{error}</p>}
    {q.trim().length>=2 && !error && <div className={s.picks}>{!results?"Buscando…":!results.length?"Sin productos disponibles":results.map(r=>
      <button key={r.code} type="button" disabled={c.codes.includes(r.code)||c.codes.length>=30} onClick={()=>change({codes:[...c.codes,r.code]})}>
        <Plus size={15}/> {r.code} · {r.name} · S/ {Number(r.unitPrice).toFixed(2)} · {r.stockUnits} disponibles
      </button>)}</div>}
    <div className={s.examples}>{c.codes.map((code,i)=><button type="button" key={code} aria-label={"Quitar "+code} onClick={()=>change({codes:c.codes.filter(x=>x!==code)})}>{i+1}. {code} ×</button>)}</div>
  </>;
}
export function Campaigns({p,channel,update}:Props){
  const cfg=p.training??initialTraining;
  const today=limaDay();
  const save=(campaigns:Campaign[])=>update({training:{...cfg,campaigns}});
  return <section className={s.card}><h2>Campañas y ofertas</h2>
    <p>En búsquedas generales, prioriza artículos compatibles en el orden elegido. Una campaña no crea descuentos ni reemplaza un modelo solicitado. Fechas inclusivas de Lima.</p>
    {cfg.campaigns.map((c,i)=>{
      const change=(part:Partial<Campaign>)=>save(cfg.campaigns.map((x,j)=>j===i?{...x,...part}:x));
      return <section className={s.split} key={i}>
        <div className={s.row}><strong>{i+1} · {!c.enabled?"Pausada":c.end<today?"Finalizada":c.start>today?"Programada":"En fecha"}</strong>
          <button type="button" onClick={()=>change({enabled:!c.enabled})}>{c.enabled?"Pausar":"Habilitar"}</button>
          <button type="button" aria-label="Eliminar campaña" onClick={()=>save(cfg.campaigns.filter((_,j)=>i!==j))}><Trash2 size={16}/></button></div>
        <label>Nombre interno<input value={c.name} maxLength={60} placeholder="Ej. Semana de audio" onChange={e=>change({name:e.target.value})}/></label>
        <div className={s.pair}><label>Inicio<input type="date" value={c.start} onChange={e=>change({start:e.target.value})}/></label>
        <label>Fin<input type="date" min={c.start} value={c.end} onChange={e=>change({end:e.target.value})}/></label></div>
        <ProductPicker c={c} channel={channel} change={change}/>
      </section>;
    })}
    <button className={s.add} type="button" disabled={cfg.campaigns.length>=10} onClick={()=>save([...cfg.campaigns,{name:"",start:today,end:today,codes:[],enabled:true}])}><Plus size={16}/> Nueva campaña</button>
  </section>;
}

type Metrics={states:Record<string,number>;stats:{key:string;label:string;count:number}[];received:number;converted:number;waiting:number;amount:number;closed:number;cases:{href:string;state:string;date:string}[]};
const states:Record<string,string>={unknown:"Envío por verificar",review:"Requiere revisión",partial:"Envío parcial"};
export function Performance({channel}:{channel:AstraChannel}){
  const [days,setDays]=useState("7");
  const [metrics,setMetrics]=useState<Metrics>();
  const [error,setError]=useState("");
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let active=true;
    trainingRequest({action:"stats",channel,days}).then(m=>{if(active)setMetrics(m);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[days,channel,attempt]);
  const m=metrics;
  return <section className={s.card}>
    <div className={s.row}><h2>Rendimiento</h2><div className={s.channels}>{["7","30"].map(d=><button type="button" key={d} aria-pressed={days===d} onClick={()=>{if(days!==d){setMetrics(undefined);setError("");setDays(d);}}}>{d} días</button>)}</div></div>
    {error?<p role="alert">{error} <button type="button" onClick={()=>{setError("");retry(attempt+1);}}>Reintentar</button></p>:!m?<p>Cargando ventas…</p>:<>
      <div className={s.stats}><div><b>{m.received}</b>Pedidos creados</div><div><b>{m.waiting}</b>Pendientes</div><div><b>{m.received?(100*m.converted/m.received).toFixed(1)+"%":"—"}</b>Con pago confirmado</div></div>
      <p>Conversión de pedidos creados en el periodo a pagos verificados. No incluye pruebas.</p>
      <h3>{m.closed} ventas confirmadas en el periodo · S/ {m.amount.toFixed(2)}</h3>
      {m.stats.map(x=><div className={s.row} key={x.key}><p>{x.label}</p><strong>{x.count}</strong></div>)}
      <p>Por fecha de pago. Puede incluir pedidos anteriores.</p>
      <a className={s.jump} href={"/admin/mensajes/astra/ventas?periodo="+days+"&canal="+channel}>Ver pedidos y comprobantes <ArrowUpRight size={15}/></a>
      <h3>Revisión de mensajes</h3><p>{m.states.review||0} para revisar · {m.states.partial||0} envíos parciales · {m.states.unknown||0} sin confirmación de envío</p>
      <p>Hasta 10 casos recientes. Abre la conversación para ver el contexto.</p>
      {m.cases.map((c,i)=><a className={s.jump} href={c.href} key={i} target="_blank" rel="noreferrer">{states[c.state]} · {new Date(c.date).toLocaleString("es-PE",{timeZone:"America/Lima"})}<ArrowUpRight size={15}/></a>)}
    </>}
  </section>;
}
export function RuleIndex({p,channel}:{p:Policy;channel:AstraChannel}){
  const [q,setQ]=useState("");
  const [group,setGroup]=useState("");
  const flag=(on:boolean)=>on?"Activado":"Desactivado";
  const rules=[
    ["Personalidad","Trato "+({natural:"cercano",formal:"formal",direct:"breve y directo"})[p.tone]+" · Hasta "+p.history+" mensajes anteriores."],
    ["Personalidad","Interpretar nombres populares y usos · "+flag(p.interpretNames)],
    ["Personalidad","Emoji opcional en la redacción · "+flag(p.emoji)],
    ["Estrategia","Ofrecer fotos · "+flag(p.matchPhoto)+" · Variantes · "+flag(p.matchPhoto&&p.allProductPhotos)],
    ["Estrategia","Hasta "+p.products+" alternativas sugeridas. Las galerías y el carrito tienen límites propios."],
    ["Estrategia","Catálogo · "+({ask:"Instrucciones de pedido",portal:"Enlace oficial",advisor:"Selección de la asesora"})[p.catalog]],
    ["Campañas",(p.training?.campaigns.filter(c=>c.enabled&&c.start<=limaDay()&&c.end>=limaDay()).length||0)+" campañas en fecha. Respetar siempre el modelo solicitado."],
    ["Conocimiento","Analizar imágenes · "+flag(p.images)],
    ...(channel==="WEB"?[]:[["Conocimiento","Analizar audios · "+flag(p.voice)],["Fotos","Conservar el orden de las fotos. Si el modelo no coincide, identificar la alternativa o pedir una aclaración."]]),
    ...(channel==="MESSENGER"?[["Personalidad","Usar correcciones aprobadas · "+flag(p.corrections)]]:[]),
    ["Catálogo","Distinguir qué incluye el producto de una búsqueda de accesorios. Consultar la ficha y las especificaciones."],
    ["Precios protegidos","Respetar los precios publicados. No inventar rebajas. Aplicar el precio mayorista desde el mínimo del mismo producto si la ficha lo permite."],
    ["Atención del equipo","Derivar el precio por cajón y la cotización del costo de envío. Revisar cambios de recojo a provincia."],
    ["Atención del equipo","Distinguir Yape, Plin y transferencia. El comprobante por sí solo no confirma el abono."],
    ["Atención del equipo","Posventa · registrar el caso, verificar la compra y solicitar revisión técnica. No aprobar el cambio automáticamente."],
    ["Conversación","Revisar el contexto antes de interpretar un sí, una cantidad o un número de opción. Omitir mensajes fallidos y eliminados."],
    ["Conversación","Las sugerencias, el envío automático y los seguimientos tienen controles independientes. Una respuesta de prueba no garantiza el envío."],
    ...p.rules.map(x=>[x.automatic?"Preguntas automáticas":"Sugerencias privadas",x.phrase+" → "+(x.automatic?automaticReplies[x.automatic]:x.reply)])
  ];
  const items=[...rules,...inventory];
  const filtered=items.filter(([g,title])=>(!group||group===g)&&words(q).split(" ").every(t=>words(g+" "+title).includes(t)));
  return <section className={s.card}><h2><Search size={17}/> Buscar reglas y pruebas</h2>
    <p>Los ajustes incluyen tus cambios sin guardar. Para editarlos abre «Reglas del canal» o «Entrenamiento». Las condiciones de seguridad se mantienen al cambiar de canal.</p>
    <label>Buscar por tema<input type="search" value={q} placeholder="Ej. Yape, envío, ventilador" onChange={e=>setQ(e.target.value)}/></label>
    <label>Grupo<select value={group} onChange={e=>setGroup(e.target.value)}><option value="">Todos los grupos</option>{Array.from(new Set(items.map(x=>x[0]))).sort().map(x=><option key={x}>{x}</option>)}</select></label>
    <h3>Reglas y ajustes · {filtered.filter(x=>rules.includes(x)).length}</h3>
    {filtered.filter(x=>rules.includes(x)).map(([g,t],i)=><div className={s.split} key={i}><small>{g}</small><p>{t}</p></div>)}
    <details className={s.split} key={group+q} open={!!q||!!group}><summary>Pruebas relacionadas · {filtered.filter(x=>inventory.includes(x)).length}</summary>
      <p>Casos documentados en el código. El listado no indica que se hayan ejecutado en esta conversación.</p>
      {filtered.filter(x=>inventory.includes(x)).map(([g,t],i)=><div className={s.split} key={i}><small>{g}</small><p>{t}</p></div>)}
    </details>
  </section>;
}
