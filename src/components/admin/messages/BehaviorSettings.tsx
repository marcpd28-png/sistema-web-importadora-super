"use client";
import {useState} from "react";
import {ArrowRight,RotateCcw,ShieldCheck} from "lucide-react";
import {type Policy,type Behavior,type AstraChannel,baseBehavior,initialTraining,words} from "@/lib/astra-policy";
import {behavior} from "@/lib/astra-training";
import s from "./AstraStudio.module.css";

type Entry<K extends keyof Behavior>={label:string;note:string;example?:string;scope?:"social"|"wa";options:[Behavior[K],string][]};
export const controls:{[K in keyof Behavior]:Entry<K>}={
  wholesale:{label:"Precio por mayor",note:"Primero explica el mínimo de 3 unidades del mismo modelo.",example:"¿Desde cuántas unidades es por mayor?",options:[["classic","Explicar y pedir el producto"],["quantity","Pedir producto y cantidad"],["code","Pedir código, nombre o foto"]]},
  carton:{label:"Compra por cajón",note:"La asesora mantiene la cotización. Esta pregunta se usa si falta identificar el producto.",example:"Quiero comprar por cajón",options:[["classic","Pedir modelo y cajones"],["short","Pedir solo el modelo"],["formal","Trato formal y cantidad"]]},
  destination:{label:"Envío a provincia",note:"En consultas generales sin destino. El costo se cotiza antes de pagar.",example:"¿Hacen envíos a provincia?",options:[["classic","Pregunta habitual"],["district","Preguntar ciudad y distrito"],["agency","Preguntar ciudad y agencia"]]},
  contents:{label:"¿Qué incluye el producto?",note:"Cuando el contenido está verificado y no se pidió una cantidad.",example:"¿Qué incluye el N1368?",options:[["classic","Contenido y cotización"],["only","Solo el contenido"]]},
  detail:{label:"Característica en la cotización",note:"En fichas individuales y opciones del carrito. No altera la ficha del catálogo.",example:"Precio de N1368",options:[[true,"Destacar un dato verificado"],[false,"Priorizar el precio"]]},
  cartLimit:{label:"Modelos en el carrito",note:"Para una búsqueda general con varias coincidencias. Las galerías tienen otro límite.",scope:"social",example:"Precio de parlantes",options:[[3,"Hasta 3 modelos"],[2,"Hasta 2 modelos"]]},
  coaching:{label:"Aprender de las asesoras",note:"Usa preguntas aprobadas si en este canal funcionaron en tres chats distintos y al menos en la mitad de los casos. Nunca copia mensajes ni precios.",options:[[true,"Usar preguntas aprendidas"],[false,"Mantener la pregunta base"]]},
  alternatives:{label:"Foto sin modelo exacto",note:"Solo si existe una alternativa revisada. El modelo original nunca se da por confirmado.",scope:"social",options:[["offer","Ofrecer una alternativa identificada"],["ask","Preguntar antes de ofrecerla"]]},
  clarification:{label:"Mensaje de texto ambiguo",note:"Último recurso del envío automático cuando no hay otra respuesta verificada. Los casos sensibles siguen protegidos.",options:[["standard","Pedir más información"],["photo","Pedir foto o modelo"],["usage","Preguntar por el uso"],["review","Dejar para revisión"]]},
  followup:{label:"Retomar cotizaciones",scope:"social",note:"Solo cotizaciones elegibles. No cambia los permisos de envío ni impide responder mensajes nuevos.",options:[["standard","Seguimiento habitual"],["requested","Solo recordatorios solicitados"],["off","Pausar recordatorios"]]},
  minutes:{label:"Espera mínima",scope:"social",note:"Para seguimiento habitual, de 9 a 20 h de Lima. Si el cliente pidió una hora, se respeta esa hora.",options:[[10,"10 minutos"],[20,"20 minutos"],[30,"30 minutos"],[60,"1 hora"]]},
  attachReminder:{label:"Foto en el seguimiento",scope:"social",note:"Si hay una ficha disponible y el canal permite fotos. Se respetan las fotos solicitadas.",options:[[true,"Incluir cuando corresponda"],[false,"Solo texto"]]},
};
const sections=[
  ["Ventas y envíos",["wholesale","carton","destination","cartLimit","detail"]],
  ["Preguntas y fotos",["contents","alternatives","clarification"]],
  ["Seguimiento",["followup","minutes","attachReminder","coaching"]],
] as const;
type Props={channel:AstraChannel;p:Policy;active:Policy;update:(part:Partial<Policy>)=>void;example:(message:string)=>void};
export function BehaviorSettings({channel,p,active,update,example}:Props){
  const [query,setQuery]=useState("");
  const current=behavior(p),saved=behavior(active);
  const matches=sections.map(([name,keys])=>({name,keys:keys.filter(k=>{
    const row=controls[k];
    return !(row.scope==="wa" && channel!=="WHATSAPP" || row.scope==="social" && channel==="WEB") &&
      words(query).split(" ").every(t=>words([name,row.label,row.note,row.example,...row.options.map(x=>x[1])].join(" ")).includes(t));
  })})).filter(x=>x.keys.length);
  const change=(k:keyof Behavior,value:Behavior[keyof Behavior])=>{
    const next={...current,[k]:value};
    const training:typeof initialTraining={...(p.training??initialTraining),behavior:next};
    if(!active.training?.behavior && JSON.stringify(next)===JSON.stringify(baseBehavior))delete training.behavior;
    update({training:!active.training && JSON.stringify(training)===JSON.stringify(initialTraining)?undefined:training});
  };
  return <section className={s.card}><h2>Reglas del canal</h2>
    <p>Elige cómo responder en cada caso. Los cambios se aplican al guardar. El simulador de texto permite probar los ejemplos antes de publicar.</p>
    <label>Buscar un ajuste<input type="search" placeholder="Ej. mayor, provincia, foto…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {!matches.length&&<p>Sin ajustes para esta búsqueda. Abre «Reglas y pruebas» para consultar otros casos.</p>}
    {matches.map(({name,keys})=><details className={s.groupRules} key={name+query} open={!!query||name==="Ventas y envíos"}>
      <summary>{name} · {keys.length}</summary>
      {keys.map(k=>{
        const row=controls[k];
        const disabled=(k==="minutes"&&current.followup!=="standard")||(k==="attachReminder"&&current.followup==="off");
        const label=(v:Behavior[typeof k])=>row.options.find(opt=>opt[0]===v)?.[1];
        const changed=current[k]!==saved[k];
        return <div key={k} className={s.ruleItem}>
          <label>{row.label}<select disabled={disabled} value={String(current[k])} onChange={e=>change(k,row.options.find(x=>String(x[0])===e.target.value)![0])}>
            {row.options.map(([value,title])=><option value={String(value)} key={String(value)}>{title}</option>)}
          </select></label>
          <p>{row.note}</p>
          {changed&&<div className={s.was}>Guardado · {label(saved[k])} <button type="button" onClick={()=>change(k,saved[k])}><RotateCcw size={13}/> Deshacer</button></div>}
          {row.example&&<button type="button" className={s.tryRule} onClick={()=>example(row.example!)}>Probar ejemplo <ArrowRight size={14}/></button>}
        </div>;
      })}
    </details>)}
    <div className={s.guard}><ShieldCheck size={16}/> Los precios, el stock, la verificación de abonos y la autorización de cambios siguen protegidos.</div>
  </section>;
}
