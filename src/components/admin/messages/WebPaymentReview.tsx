"use client";

import { useEffect, useRef, useState } from "react";
import { closeWebSale, pendingWebPayments } from "@/app/admin/orders/web-payment";

type Row = Awaited<ReturnType<typeof pendingWebPayments>>[number];

export function WebPaymentReview({conversationId, lastId}: {conversationId:string; lastId?:string}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [selected,setSelected] = useState<Row>();
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [refresh,setRefresh] = useState(0);

  useEffect(()=>{
    let live=true;
    pendingWebPayments(conversationId).then(data=>{
      if(live) setRows(data);
    }).catch(()=>{if(live) setMessage("No se pudieron consultar los abonos. Actualiza el chat.");});
    return ()=>{live=false;};
  },[conversationId,lastId,refresh]);

  async function confirm(data:FormData) {
    if(!selected || busy) return;
    const value=String(data.get("amount")).trim().replace(",",".");
    if(!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return setError("Revisa el importe en soles.");
    setBusy(true);
    setError("");
    try {
      const result=await closeWebSale({
        conversationId,orderId:selected.orderId,proofId:selected.proofId,
        verifiedInBank:data.get("verified")==="on",
        payment:{method:data.get("method"),reference:data.get("operation"),amountCents:Math.round(Number(value)*100)}
      });
      if(result.error) return setError(result.error);
      setRows(current=>current.filter(row=>row.orderId!==selected.orderId));
      setMessage("Pago confirmado · Venta cerrada "+selected.number+" · S/ "+selected.total);
      dialog.current?.close();
      setRefresh(n=>n+1);
    } catch {
      setError("No se pudo comprobar el resultado. Revisa el estado del pedido antes de reintentar.");
    } finally { setBusy(false); }
  }

  if(!rows.length && !message && !selected) return null;
  return <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",padding:"4px 10px"}}>
    {rows.map(row=><button key={row.orderId} type="button" className="btn btn-primary"
      onClick={()=>{setSelected(row);setError("");dialog.current?.showModal();}}>
      Verificar pago · {row.number} · S/ {row.total}
    </button>)}
    {message && <span role="status">{message} <button type="button" onClick={()=>setMessage("")}>Cerrar</button></span>}
    <dialog ref={dialog} aria-label="Verificar pago" onClose={()=>setSelected(undefined)}
      onCancel={event=>{if(busy) event.preventDefault();}}
      style={{margin:"auto",width:"min(410px,94vw)",border:0,borderRadius:16,padding:22,color:"#18213b",background:"white"}}>
      {selected && <form style={{display:"grid",gap:14}} onSubmit={e=>{e.preventDefault();void confirm(new FormData(e.currentTarget));}}>
        <strong>Verificar pago · {selected.number} · S/ {selected.total}</strong>
        <p>Abre la app de la tienda y busca el ingreso. La foto del cliente por sí sola no acredita el pago.</p>
        <label>Medio de pago<select className="input" name="method" required defaultValue="">
          <option value="" disabled>Selecciona el medio</option>
          <option value="YAPE">Yape</option><option value="PLIN">Plin</option>
          <option value="TRANSFERENCIA">Transferencia bancaria</option>
        </select></label>
        <label>Importe recibido en soles<input className="input" name="amount" required inputMode="decimal" autoComplete="off"/></label>
        <label>Número de operación en la app<input className="input" name="operation" required minLength={6} maxLength={64} autoComplete="off"/></label>
        <label><input type="checkbox" name="verified" required/> Comprobé el abono en la cuenta de la tienda y corresponde a este pedido.</label>
        {error && <p role="alert" style={{color:"#b42318"}}>{error}</p>}
        <button disabled={busy} type="submit" className="btn btn-primary">{busy?"Registrando…":"Confirmar pago y cerrar venta"}</button>
        <button disabled={busy} type="button" className="btn btn-outline" onClick={()=>dialog.current?.close()}>Cancelar</button>
      </form>}
    </dialog>
  </div>;
}
