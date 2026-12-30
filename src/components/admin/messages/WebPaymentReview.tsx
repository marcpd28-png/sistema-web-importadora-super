"use client";

import { useEffect, useRef, useState } from "react";
import { closeChatSale, pendingChatPayments } from "@/app/admin/orders/web-payment";
import { showSaleShare } from "./SaleShare";
import { storePickup } from "@/lib/delivery-quote";

type Row = Awaited<ReturnType<typeof pendingChatPayments>>[number];

export function ChatPaymentReview({channel, conversationId, lastId, orderId}: {channel:"WEB"|"WHATSAPP"|"MESSENGER";conversationId:string; lastId?:string; orderId?:string}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [selected,setSelected] = useState<Row>();
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [refresh,setRefresh] = useState(0);

  useEffect(()=>{
    let live=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let retries=0;
    const load=async()=>{
      if(!live)return;
      let waiting=false;
      try{
        if(!document.hidden){
          const payments=await pendingChatPayments(conversationId,channel);
          const data=orderId ? payments.filter(row=>row.orderId===orderId) : payments;
          if(!live)return;
          waiting=data.some(row=>!row.details);
          setRows(data);
          setSelected(prev=>prev?data.find(row=>row.proofId===prev.proofId)??prev:undefined);
        }
      }catch{if(live)setMessage("No se pudieron consultar los abonos. Actualiza el chat.");}
      if(live)timer=setTimeout(load,waiting&&retries++<3?4000:20000);
    };
    void load();
    return ()=>{live=false;clearTimeout(timer);};
  },[channel,conversationId,lastId,refresh,orderId]);

  async function confirm(data:FormData) {
    if(!selected || busy) return;
    const value=String(data.get("amount")).trim().replace(",",".");
    if(!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return setError("Revisa el importe en soles.");
    setBusy(true);
    setError("");
    try {
      const result=await closeChatSale({
        channel,conversationId,orderId:selected.orderId,proofId:selected.proofId,
        verifiedInBank:data.get("verified")==="on",
        payment:{method:data.get("method"),reference:data.get("operation"),amountCents:Math.round(Number(value)*100)}
      });
      if(result.error) return setError(result.error);
      setRows(current=>current.filter(row=>row.orderId!==selected.orderId));
      setMessage("Pago confirmado · Venta cerrada "+selected.number+" · S/ "+selected.total);
      dialog.current?.close();
      showSaleShare(selected.orderId);
      setRefresh(n=>n+1);
    } catch {
      setError("No se pudo comprobar el resultado. Revisa el estado del pedido antes de reintentar.");
    } finally { setBusy(false); }
  }

  if(!rows.length && !message && !selected) return null;
  return <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",padding:"4px 10px"}}>
    {rows.map(row=><button key={row.orderId} type="button" className="btn btn-primary"
      onClick={()=>{setSelected(row);setError("");dialog.current?.showModal();}}>
      Verificar {row.evidence.key==="unknown"||row.evidence.key==="conflict"?"pago":row.evidence.label} · {row.number} · S/ {row.total}
    </button>)}
    {message && <span role="status" style={{display:"flex",alignItems:"center",gap:10,color:"#08684c",fontWeight:600}}>
      {message} <button type="button" className="btn btn-outline" onClick={()=>setMessage("")}>Cerrar</button></span>}
    <dialog ref={dialog} aria-label="Verificar pago" onClose={()=>setSelected(undefined)}
      onCancel={event=>{if(busy) event.preventDefault();}}
      style={{margin:"auto",width:"min(410px,94vw)",border:0,borderRadius:16,padding:22,color:"#18213b",background:"white"}}>
      {selected && <form style={{display:"grid",gap:14}} onChange={()=>setError("")} onSubmit={e=>{e.preventDefault();void confirm(new FormData(e.currentTarget));}}>
        <strong>Verificar pago · {selected.number} · S/ {selected.total}</strong>
        {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_SUPERBOT_SHALOM === "1" &&
          <strong style={{color:"#9a3412"}}>Simulación local · Sin abono bancario real</strong>}
        {selected.pickup && <div className="proof-preview">
          <b>Recojo en tienda · Sin costo de envío</b>
          <a target="_blank" rel="noreferrer" href={storePickup.map}>{storePickup.address} ↗</a>
        </div>}
        {selected.localDelivery && <div className="proof-preview">
          <b>Productos S/ {selected.localDelivery.subtotal} + envío S/ {selected.localDelivery.freight}</b>
          <span>{selected.localDelivery.address}</span>
        </div>}
        {selected.shalom && <div className="proof-preview">
          <b>{selected.shalomTransferCents
            ? "El total incluye S/ " + (selected.shalomTransferCents / 100).toFixed(2) + " de traslado a Shalom."
            : "Traslado a Shalom sin costo."} El flete se paga al recoger.</b><br />{selected.shalom}
        </div>}
        <p>Abre la app de la tienda y busca el ingreso. La captura del cliente por sí sola no acredita el pago.</p>
        <div className="proof-preview">
          <strong data-warning={selected.evidence.key==="conflict"}>{selected.evidence.label} · Por verificar</strong>
          <span>{selected.evidence.detail}</span>
          {selected.evidence.key==="conflict"&&<strong data-warning="true">Revisa el archivo y el movimiento en la cuenta antes de confirmar.</strong>}
          {selected.balance && !selected.balance.review ? <>
            <span data-warning={selected.balance.differenceCents !== 0}>
              Detectado S/ {(selected.balance.detectedCents / 100).toFixed(2)} · {selected.balance.differenceCents === 0
                ? "Coincide con el total"
                : (selected.balance.differenceCents > 0 ? "Falta S/ " : "Exceso S/ ") +
                  (Math.abs(selected.balance.differenceCents) / 100).toFixed(2)}
            </span>
            {selected.balance.repeated && <span>Operación repetida · Contada una vez</span>}
          </> : <span>Importe por verificar</span>}
          {selected.details && <>
            <span>{[selected.details.bankLabel,selected.details.date,selected.details.time].filter(Boolean).join(" · ")}</span>
            <span>{selected.details.store?"Se lee Original JJ S.A.C.":"Revisa el beneficiario en el comprobante"}</span>
            {selected.details.operation&&<span data-clarity-mask="true" style={{overflowWrap:"anywhere"}}>Operación leída · {selected.details.operation}</span>}
            {selected.details.crossChecked && !selected.details.warning && <span>Lecturas coincidentes · Falta verificar el ingreso</span>}
            {selected.details.duplicate && !selected.details.warning &&<strong data-warning="true">Esta operación ya está registrada. Revisa el abono.</strong>}
          </>}
        </div>
        <label>Medio de pago<select className="input" name="method" required defaultValue="">
          <option value="" disabled>Selecciona el medio</option>
          <option value="YAPE">Yape</option><option value="PLIN">Plin</option>
          <option value="TRANSFERENCIA">Transferencia bancaria</option>
          <option value="DEPOSITO">Depósito en cuenta</option>
        </select></label>
        <label>Importe recibido en soles<input className="input" name="amount" required inputMode="decimal" autoComplete="off"/></label>
        <label>Número de operación en la app<input className="input" name="operation" required minLength={6} maxLength={64} autoComplete="off"/></label>
        <label style={{display:"flex",alignItems:"flex-start",gap:9}}><input style={{width:18,height:18,flexShrink:0}} type="checkbox" name="verified" required/> Comprobé el abono en la cuenta de la tienda y corresponde a este pedido.</label>
        {channel!=="WEB" && <small>Se intentará enviar una confirmación al cliente dentro del plazo del canal. Comprueba el envío en el chat.</small>}
        {error && <p role="alert" style={{color:"#b42318"}}>{error}</p>}
        <button disabled={busy} type="submit" className="btn btn-primary">{busy?"Registrando…":"Confirmar pago y cerrar venta"}</button>
        <button disabled={busy} type="button" className="btn btn-outline" onClick={()=>dialog.current?.close()}>Cancelar</button>
      </form>}
    </dialog>
  </div>;
}
