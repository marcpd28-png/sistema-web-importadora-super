"use client";
import {useState} from "react";
import {BookOpen,LockKeyhole,SlidersHorizontal,ArrowRight} from "lucide-react";
import {optionKeys,selected,type OptionKey} from "@/lib/astra-options";
import {channelNames,initialTraining,words,type Policy,type Behavior,type AstraChannel,type StudioData} from "@/lib/astra-policy";
import {automaticReplies,behavior,limaDay} from "@/lib/astra-training";
import catalog from "@/lib/superbot-directory.json";
import inventory from "@/lib/astra-rule-index.json";
import {controls} from "./BehaviorSettings";
import s from "./AstraStudio.module.css";
import d from "./RuleDirectory.module.css";

const modes=["Todas","Solo código","Con ajustes","Ajustar aquí","Mi canal","Pruebas"] as const;
const locked=catalog.filter(x=>!x.edit).length;
const social=["Opciones del carrito","Respuesta a «está caro»","Alternativas en fotos","Audios en canales sociales","Frecuencia del seguimiento","Fotos en seguimientos"];
function scope(title:string,channel:AstraChannel,limit=""){
  if(limit==="social"&&channel==="WEB")return "WhatsApp o Messenger";
  if(limit==="messenger"&&channel!=="MESSENGER")return "Messenger";
  if(limit==="notWA"&&channel==="WHATSAPP")return "Messenger o Chat web";
  if(title==="Preguntas comerciales aprendidas"&&channel!=="WHATSAPP")return "WhatsApp";
  if(title==="Usar correcciones de Messenger"&&channel!=="MESSENGER")return "Messenger";
  if(social.includes(title)&&channel==="WEB")return "WhatsApp o Messenger";
}
function settings(p:Policy,channel:AstraChannel){
  const flag=(on:boolean)=>on?"Activado":"Desactivado";
  const cfg=behavior(p);
  return [
    ["Personalidad","Trato "+({natural:"cercano",formal:"formal",direct:"breve y directo"})[p.tone]+" · Hasta "+p.history+" mensajes anteriores."],
    ["Personalidad","Interpretar nombres y usos · "+flag(p.interpretNames)],
    ["Personalidad","Emoji opcional · "+flag(p.emoji)],
    ["Estrategia","Ofrecer fotos · "+flag(p.matchPhoto)+" · Variantes · "+flag(p.matchPhoto&&p.allProductPhotos)],
    ["Estrategia","Hasta "+p.products+" alternativas sugeridas. Las galerías y el carrito tienen límites propios."],
    ["Estrategia","Catálogo · "+({ask:"Instrucciones de pedido",portal:"Enlace oficial",advisor:"Selección de la asesora"})[p.catalog]],
    ["Campañas",(p.training?.campaigns.filter(c=>c.enabled&&c.start<=limaDay()&&c.end>=limaDay()).length||0)+" campañas en fecha."],
    ["Conocimiento","Analizar imágenes · "+flag(p.images)],
    ...(channel==="WEB"?[]:[["Conocimiento","Analizar audios · "+flag(p.voice)]]),
    ...(channel==="MESSENGER"?[["Personalidad","Usar correcciones aprobadas · "+flag(p.corrections)]]:[]),
    ...Object.entries(controls).filter(([,r])=>!(r.scope==="social"&&channel==="WEB"||r.scope==="wa"&&channel!=="WHATSAPP"))
      .map(([k,r])=>["Reglas del canal",r.label+" · "+r.options.find(([v])=>v===cfg[k as keyof Behavior])?.[1]]),
    ...p.rules.map(x=>["Entrenamiento",(x.automatic?"Pregunta automática":"Sugerencia privada")+" · "+x.phrase+" → "+(x.automatic?automaticReplies[x.automatic]:x.reply)])
  ];
}

type Rule=typeof catalog[number];
type Props={p:Policy;active:Policy;update:(change:Partial<Policy>)=>void;channel:AstraChannel;source:StudioData["source"];onEdit:(name:string)=>void};
function Option({rule,p,active,update,channel}:{rule:Rule}&Pick<Props,"p"|"active"|"update"|"channel">){
  const key=rule.option as OptionKey;
  const enabled=selected(p,key),saved=selected(active,key);
  function change(value:boolean){
    const next=optionKeys.filter(k=>k===key?value:selected(p,k));
    const training={...(p.training??initialTraining)};
    if(next.length)training.options=next;
    else delete training.options;
    update({training:!active.training&&JSON.stringify(training)===JSON.stringify(initialTraining)?undefined:training});
  }
  return <div className={d.control}>
    <label>{rule.note}<select value={Number(enabled)} onChange={e=>change(e.target.value==="1")}>
      {rule.choices.map((choice,i)=><option key={i} value={i}>{choice}</option>)}
    </select></label>
    <p>{rule.choices[Number(enabled)]}</p>
    <small>{channelNames[channel]} · {enabled===saved?"Guardado":"Cambio sin guardar"}</small>
    {enabled!==saved&&<button type="button" onClick={()=>change(saved)}>Deshacer</button>}
    {enabled&&saved&&<button type="button" onClick={()=>change(false)}>Restablecer original</button>}
    {rule.scope==="messenger"&&!p.corrections&&<p>Las correcciones de Messenger están desactivadas en Personalidad.</p>}
  </div>;
}
export function RuleDirectory({p,channel,source,onEdit,update,active}:Props){
  const [mode,setMode]=useState<typeof modes[number]>("Todas");
  const [query,setQuery]=useState("");
  const [topic,setTopic]=useState("");
  const [limit,setLimit]=useState(12);
  const current=settings(p,channel);
  const inline=catalog.filter(r=>r.option&&!scope(r.title,channel,r.scope));
  const counts=[catalog.length,locked,catalog.length-locked,inline.length,current.length+inline.length,inventory.length];
  const tests=mode==="Pruebas", mine=mode==="Mi canal";
  const rows=tests?inventory:current;
  const list=mode==="Ajustar aquí"?inline:catalog.filter(r=>mode==="Solo código"?!r.edit:mode==="Con ajustes"?!!r.edit:true);
  const groups=Array.from(new Set(tests?rows.map(r=>r[0]):mine?[...rows.map(r=>r[0]),...inline.map(r=>r.topic)]:list.map(r=>r.topic)));
  const tokens=words(query).split(" ");
  function match(group:string,...values:string[]){
    if(topic&&group!==topic)return false;
    const text=words([group,...values].join(" "));
    return tokens.every(t=>text.includes(t));
  }
  const rules=(mine?inline:list).filter(r=>match(r.topic,r.title,r.description,r.example,r.edit,r.note,...r.choices,...r.details,...r.sources));
  const items=rows.filter(([g,t])=>match(g,t));
  const total=tests?items.length:mine?items.length+rules.length:rules.length;
  return <section className={s.card+" "+d.directory}>
    <h2><BookOpen size={18}/> Biblioteca de reglas</h2>
    <p>Elige el canal arriba. En «Ajustar aquí» abre una regla y elige una opción. La primera conserva el comportamiento original. Pulsa «Guardar cambios» para aplicarla.</p>
    <div className={d.filters}>{modes.map((m,i)=><button key={m} type="button" aria-pressed={mode===m}
      onClick={()=>{setMode(m);setTopic("");setLimit(12);}}>{m} <span>{counts[i]}</span></button>)}</div>
    <p>{tests?"Casos de prueba del código. Aquí se muestran los títulos, sin ejecutar las pruebas.":mine?
      channelNames[channel]+" · Incluye los cambios sin guardar. Las reglas personalizadas aparecen en Entrenamiento.":
      mode==="Solo código"?"Estas reglas requieren desarrollo para cambiar su lógica. Los precios y las existencias se consultan en el catálogo.":
      "Los ajustes dependen del canal seleccionado. Las condiciones de seguridad siguen vigentes."}</p>
    <div className={d.fields}>
      <label>Buscar<input type="search" value={query} placeholder="Yape, precio, envío…" onChange={e=>{setQuery(e.target.value);setLimit(12);}}/></label>
      <label>Tema<select value={topic} onChange={e=>{setTopic(e.target.value);setLimit(12);}}><option value="">Todos los temas</option>{groups.map(g=><option key={g}>{g}</option>)}</select></label>
    </div>
    <p role="status">{total} {total===1?"resultado":"resultados"}{!total&&" · Prueba con otra palabra o cambia de filtro."}</p>
    {(tests||mine)&&items.slice(0,limit).map(([g,t],i)=><div className={d.entry} key={i}><small>{g}</small><p>{t}</p>
      {mine&&<button type="button" onClick={()=>onEdit(g)}>Abrir {g} <ArrowRight size={14}/></button>}</div>)}
    {!tests&&rules.slice(0,mine?Math.max(0,limit-items.length):limit).map(r=>{
      const other=scope(r.title,channel,r.scope);
      return <details key={r.title} className={d.entry}>
        <summary><span className={r.edit?d.adjust:d.lock}>{r.edit?<><SlidersHorizontal size={12}/> {r.option&&!other?(selected(p,r.option as OptionKey)!==selected(active,r.option as OptionKey)?"Sin guardar":selected(p,r.option as OptionKey)?"Personalizada":"Ajustar aquí"):"Con ajustes"}</>:<><LockKeyhole size={12}/> Solo código</>}</span>{r.title}<small>{r.topic}</small></summary>
        <p>{r.option&&<strong>Original · </strong>}{r.description}</p>
        <p className={d.example}><strong>Ejemplo</strong> · {r.example}</p>
        {r.details.length>0&&<ul>{r.details.map((t,i)=><li key={i}>{t}</li>)}</ul>}
        {r.title==="Usar correcciones de Messenger"&&<p>{source.accepted} aprobadas · {source.pending} pendientes de revisión. Solo se usan las aprobadas. <a href="/admin/mensajes/correcciones">Ver correcciones</a></p>}
        {!r.option&&r.note&&<p><strong>{r.edit?"Qué puedes cambiar":"Por qué se protege"}</strong> · {r.note}</p>}
        {other?<p>Selecciona {other} para acceder al ajuste.</p>:
          r.option?<Option rule={r} p={p} active={active} update={update} channel={channel}/>:
          r.edit==="Correcciones"||r.edit==="Automatizaciones"?<a target="_blank" rel="noopener" href={r.edit==="Correcciones"?"/admin/mensajes/correcciones":"/admin/mensajes/automatizaciones"}>Abrir {r.edit} ↗</a>:
          r.edit?<button type="button" onClick={()=>onEdit(r.edit)}>Abrir {r.edit} <ArrowRight size={14}/></button>:null}
        <details className={d.source}><summary>Origen técnico</summary>{r.sources.map(f=><code key={f}>src/lib/{f}.ts</code>)}</details>
      </details>;
    })}
    {total>limit&&<button type="button" onClick={()=>setLimit(limit+12)}>Ver más · quedan {total-limit}</button>}
  </section>;
}
