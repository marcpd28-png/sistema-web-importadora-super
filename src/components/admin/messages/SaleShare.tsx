"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, MessageCircle, Paperclip, Share2, X } from "lucide-react";
import { saleFile, saleText, salesGroup, salesWhatsAppLink, type SalePacket } from "@/lib/sale-share";
import s from "./sale-share.module.css";

const eventName = "super:confirmed-sale";
export function showSaleShare(id: string) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: id }));
}

export function SaleShareButton({ id, orderNumber }: { id: string; orderNumber?: string }) {
  return <button type="button" className={orderNumber ? s.whatsapp : s.open} aria-haspopup="dialog"
    aria-label={orderNumber ? "Compartir " + orderNumber + " por WhatsApp" : undefined} onClick={()=>showSaleShare(id)}>
    <MessageCircle size={16} aria-hidden/> {orderNumber ? "WhatsApp" : "Compartir venta"}
  </button>;
}

// Keep the dialog outside the row removed when the payment queue refreshes.
export function SaleShareHost() {
  const [id, setId] = useState("");
  useEffect(()=>{
    function open(event: Event) {
      const value = (event as CustomEvent).detail;
      if (typeof value === "string" && value && value.length <= 200) setId(value);
    }
    window.addEventListener(eventName, open);
    return ()=>window.removeEventListener(eventName, open);
  }, []);
  return id ? <SaleDialog key={id} id={id} close={()=>setId("")}/> : null;
}

function SaleDialog({id, close}: {id: string; close: ()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [packet, setPacket] = useState<SalePacket>();
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(()=>{
    dialog.current?.showModal();
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      try {
        const res = await fetch("/api/admin/ventas/whatsapp?id="+encodeURIComponent(id), {signal,cache:"no-store"});
        if (!res.ok) throw Error();
        const sale: SalePacket = await res.json();
        if (signal.aborted || sale.id !== id) throw Error();
        setText(saleText(sale, window.location.origin));
        setPacket(sale);
        if (sale.files.length && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
          setPreparing(true);
          try {
            const attachments = await Promise.all(sale.files.map(f=>saleFile(f,signal)));
            if (!signal.aborted && navigator.canShare({files:attachments, text:sale.text})) setFiles(attachments);
          } catch {
            if (!signal.aborted) setNotice("No se pudieron cargar todos los archivos. Revisa los enlaces antes de enviar.");
          } finally {
            if (!signal.aborted) setPreparing(false);
          }
        }
      } catch { if (!signal.aborted) setFailed(true); }
    }
    void load();
    return ()=>controller.abort();
  }, [id,reload]);

  async function copy() {
    try { await navigator.clipboard.writeText(text); setNotice(packet?.files.length ? "Texto y enlaces privados copiados." : "Mensaje copiado."); }
    catch { setNotice("Selecciona el texto de la vista previa y adjunta los archivos manualmente."); }
  }
  async function share() {
    if (!packet || !files.length) return;
    try { await navigator.share({files, text: packet.text}); }
    catch (e) {
      if (!(e instanceof Error && e.name==="AbortError")) setNotice("Abre los adjuntos y compártelos manualmente.");
    }
  }
  return <dialog ref={dialog} className={s.dialog} aria-labelledby="sale-share-title" onClose={close} data-clarity-mask="true">
    <header>
      <div><small><CheckCircle2 size={16} aria-hidden/> Pago confirmado</small>
        <h2 id="sale-share-title">Compartir venta {packet?.number}</h2></div>
      <button type="button" aria-label="Cerrar" onClick={()=>dialog.current?.close()}><X size={20}/></button>
    </header>
    {failed ? <div role="alert">No se pudo abrir la ficha. Comprueba que el pedido siga pagado y tengas acceso al chat.
      <button type="button" onClick={()=>{setFailed(false);setReload(r=>r+1);}}>Volver a consultar</button></div> :
      !packet ? <p role="status">Preparando la venta…</p> : <>
        <p className={s.group}>En WhatsApp elige el grupo <b>{salesGroup}</b></p>
        <pre tabIndex={0} aria-label="Vista previa del mensaje">{packet.text}</pre>
        {packet.missing.length>0 && <p className={s.warning} role="status">Por revisar · {packet.missing.join(", ")}.</p>}
        {packet.files.length>0 && <div className={s.files}>
          {packet.files.map(f=><a key={f.path} href={f.path} target="_blank" rel="noreferrer">
            <Paperclip size={15} aria-hidden/>{f.name}<ExternalLink size={14} aria-hidden/>
          </a>)}
        </div>}
        {preparing && <p role="status">Preparando archivos…</p>}
        {files.length > 0 && <button type="button" className={s.send} onClick={share}>
          <Share2 size={18} aria-hidden/>Compartir con archivos ({files.length})
        </button>}
        <p className={s.hint}>
          {files.length > 0 ? "Elige WhatsApp, revisa los adjuntos y pulsa Enviar." :
            packet.files.length ? "Los enlaces privados solo se abren con acceso a Super." : "Revisa el mensaje antes de enviarlo."}
        </p>
        <div className={s.actions}>
          <a className={files.length ? s.alternate : s.send} href={salesWhatsAppLink(text)} target="_blank" rel="noreferrer noopener">
            <MessageCircle size={18} aria-hidden/>{packet.files.length ? "WhatsApp con enlaces" : "Abrir WhatsApp"}
          </a>
          <button type="button" onClick={copy}><Copy size={16} aria-hidden/>Copiar texto</button>
        </div>
        {files.length > 0 && <p className={s.hint}>Los enlaces requieren iniciar sesión en Super.</p>}
        {notice && <p role="status">{notice}</p>}
      </>}
  </dialog>;
}
