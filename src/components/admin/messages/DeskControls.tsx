"use client";

import { useState, type ReactNode } from "react";
import { Bot, Hand, Package, ShoppingCart, UserRound, Undo2 } from "lucide-react";

export function DeskTabs({products,sale,customer}:{products:ReactNode;sale:ReactNode;customer:ReactNode}){
  const [tab,setTab]=useState(products?0:1);
  return <>
    <nav className="desk-tabs" aria-label="Herramientas del cliente">
      {[Package,ShoppingCart,UserRound].map((Icon,index)=>index===0&&!products?null:
        <button key={index} type="button" aria-pressed={tab===index} onClick={e=>{
          setTab(index);
          e.currentTarget.closest(".messages-customer-panel")?.scrollTo(0,0);
        }}><Icon size={16} aria-hidden/>{["Productos","Venta","Cliente"][index]}</button>)}
    </nav>
    <div hidden={tab!==0}>{products}</div>
    <div hidden={tab!==1}>{sale}</div>
    <div hidden={tab!==2}>{customer}</div>
  </>;
}

export function DeskControl({manual,automatic,busy,owner,canJoin,shared,onTake,onReturn,onFinish}:{
  manual:boolean;automatic:boolean;busy:boolean;owner?:string;canJoin?:boolean;shared?:boolean;
  onTake:()=>void;onReturn:()=>void;onFinish?:()=>void;
}){
  return <div className="desk-control">
    <span className="desk-bot">{manual||owner?<UserRound size={20}/>:<Bot size={21}/>}</span>
    <div role="status"><strong>{shared?"Atención compartida con "+owner:manual?"Tú atiendes":owner?"Atiende "+owner:automatic?"Superbot activo":"Requiere atención"}</strong>
      <small>{manual||shared?"Superbot en pausa":canJoin?"Puedes responder sin cambiar la asignación.":owner?"Revisa la asignación":automatic?"Toma el chat para responder tú.":"La respuesta automática está en pausa."}</small></div>
    {manual && onFinish && <button type="button" className="btn btn-outline" disabled={busy} onClick={onFinish}>Finalizar atención</button>}
    {!shared && <button type="button" className={manual?"btn btn-outline":"btn btn-primary"} disabled={busy || (!!owner && !canJoin)} onClick={manual?onReturn:onTake}>
      {manual?<Undo2 size={16}/>:<Hand size={16}/>}{busy?"Espera…":manual?"Devolver a Superbot":owner&&!canJoin?"En atención":"Tomar chat"}
    </button>}
  </div>;
}
