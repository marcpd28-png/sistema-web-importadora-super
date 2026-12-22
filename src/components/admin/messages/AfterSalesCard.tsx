import {AlertTriangle,ClipboardList} from "lucide-react";
import type {parseCase} from "@/lib/after-sales-card";
import s from "./AfterSalesCard.module.css";

export function AfterSalesCard({data,name}:{data:NonNullable<ReturnType<typeof parseCase>>;name?:string}){
  const title=name?.replace(/^\([^)]+\)\s*/,"").replace(/^SQ\s+/i,"").replace(/\s+cod\.?\s+\S+$/i,"");
  return <article className={s.card}>
    <header><ClipboardList size={15}/> {data.action==="cambio"?"Cambio solicitado":"Revisión solicitada"}</header>
    <strong>{title||data.code}</strong>
    {data.urgent&&<div className={s.alert}><AlertTriangle size={15}/> Atención prioritaria · Revisión técnica</div>}
    <p>{data.fault}</p>
    <div className={s.next}>{data.verified?"Compra verificada · Revisar la falla":"Verificar la compra y revisar la falla"}</div>
    <details><summary>Ver datos del caso</summary>
      <dl><dt>Caso</dt><dd>{data.number}</dd><dt>Producto</dt><dd>{data.code}</dd>
      <dt>Pedido o comprobante</dt><dd>{data.receipt}</dd>
      <dt>Origen</dt><dd>{data.source}</dd></dl>
    </details>
  </article>;
}
