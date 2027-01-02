"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Copy, ExternalLink, FileText, MessageCircle, MessageSquareText, ReceiptText, Share2, Users, X } from "lucide-react";
import { saleCaptionLimit, saleFile, saleText, salesGroup, salesWhatsAppLink, type SalePacket } from "@/lib/sale-share";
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
  const [preview, setPreview] = useState(false);
  const [extension, setExtension] = useState<"absent" | "ready" | "busy" | "prepared" | "error">("absent");
  const bridge = useRef<HTMLDivElement>(null);

  // Chrome inserts its own trusted button after the original message. Keep both
  // nodes mounted when toggling the preview and let the extension verify the files.
  useEffect(() => {
    const host = bridge.current;
    if (!host || !packet || packet.missing.length) return;
    function sync() {
      const panel = host?.querySelector("[data-super-venta]");
      const button = panel?.querySelector("button");
      const status = panel?.querySelector("[role=status]")?.textContent;
      if (!button) setExtension("absent");
      else if (button.disabled) setExtension(status?.startsWith("Revisa WhatsApp Web.") ? "prepared" : "busy");
      else setExtension(status?.startsWith("No se pudo") ? "error" : "ready");
    }
    const observer = new MutationObserver(sync);
    observer.observe(host, { subtree: true, childList: true, characterData: true, attributeFilter: ["disabled"] });
    sync();
    return () => observer.disconnect();
  }, [packet]);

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

  async function copy(withLinks: boolean) {
    if (!packet) return;
    try {
      await navigator.clipboard.writeText(withLinks ? text : packet.text);
      setNotice(withLinks && packet.files.length ? "Texto y enlaces privados copiados." : "Ficha del pedido copiada.");
    } catch {
      setPreview(true);
      setNotice("Selecciona el texto de la vista previa y adjunta los archivos manualmente.");
    }
  }
  async function share() {
    if (!packet || !files.length) return;
    try { await navigator.share({files, text: packet.text}); }
    catch (e) {
      if (!(e instanceof Error && e.name==="AbortError")) setNotice("Abre los adjuntos y compártelos manualmente.");
    }
  }
  const summary = packet?.summary;
  const count = packet?.files.length ?? 0;
  const hasExtension = extension !== "absent";
  const longMessage = !!packet && packet.text.length > saleCaptionLimit;
  const nativeShare = files.length > 0;
  const fileButton = <button type="button" className={hasExtension ? undefined : s.send} onClick={share}>
    <Share2 size={18} aria-hidden/> {hasExtension ? "Compartir archivos con otra aplicación" : "Compartir con archivos"}
  </button>;
  const linkButton = <a className={hasExtension || nativeShare ? undefined : s.send}
    href={salesWhatsAppLink(text)} target="_blank" rel="noreferrer noopener">
    <MessageCircle size={18} aria-hidden/>{count ? "Abrir WhatsApp con enlaces" : "Abrir WhatsApp"}
  </a>;

  return <dialog ref={dialog} className={s.dialog} aria-labelledby="sale-share-title" onClose={close} data-clarity-mask="true">
    <header>
      <div>
        {packet && <div className={s.badge}><CheckCircle2 size={16} aria-hidden/> Pago confirmado</div>}
        <h2 id="sale-share-title">Compartir venta {packet?.number}</h2>
      </div>
      <button className={s.close} type="button" aria-label="Cerrar" onClick={()=>dialog.current?.close()}><X size={21}/></button>
    </header>
    {failed ? <div role="alert">No se pudo abrir la ficha. Comprueba que el pedido siga pagado y tengas acceso al chat.
      <button className={s.send} type="button" onClick={()=>{setFailed(false);setReload(r=>r+1);}}>Volver a consultar</button></div> :
      !packet ? <p role="status">Preparando la venta…</p> : <>
        <div className={s.group}>
          <span className={s.icon}><Users size={21} aria-hidden/></span>
          <div><small>En WhatsApp, elige el grupo</small><strong>{salesGroup}</strong></div>
        </div>
        {summary && <div className={s.total}>
          <div><strong>{summary.name || "Cliente"}</strong><small>{summary.phone}</small></div>
          <div><strong>S/ {summary.total}</strong>
            <small>{summary.method}{summary.operation && " · Op. " + summary.operation}</small>
          </div>
        </div>}
        {summary && <p className={s.delivery}><b>Entrega</b> · {summary.delivery}</p>}
        {packet.addressWarning && <p className={s.warning} role="status">{packet.addressWarning}.</p>}
        {packet.missing.length > 0 && <p className={s.warning} role="status">Por revisar · {packet.missing.join(", ")}.</p>}
        <div className={s.row}>
          <strong>{count === 0 ? "Sin archivos" : count === 1 ? "1 archivo" : count + " archivos"}</strong>
          <button type="button" aria-controls="sale-preview" aria-expanded={preview} onClick={()=>setPreview(!preview)}>
            <MessageSquareText size={16} aria-hidden/>{preview ? "Ocultar mensaje" : "Ver mensaje"}
          </button>
        </div>
        {count > 0 && <div className={s.files}>
          {packet.files.map(file => {
            const quote = file.path.startsWith("/api/admin/quotes/");
            return <a key={file.path} href={file.path} target="_blank" rel="noreferrer" title={file.name}>
              <span className={quote ? s.pdf : s.proof}>{quote ? <FileText size={21} aria-hidden/> : <ReceiptText size={21} aria-hidden/>}</span>
              <span>{quote ? "Cotización" : "Comprobante"}
                <small>{quote ? (summary?.quoteNumber || file.name) + " · PDF" :
                  [summary?.method, packet.number].filter(Boolean).join(" · ")}</small>
              </span>
              <ExternalLink size={15} aria-hidden/>
            </a>;
          })}
        </div>}
        <div ref={bridge} className={s.bridge} data-available={packet.missing.length === 0} data-state={extension}>
          <pre id="sale-preview" hidden={!preview} tabIndex={0} aria-label="Vista previa del mensaje">{packet.text}</pre>
          {(preview || longMessage) && <button className={s.copy} type="button" onClick={()=>copy(false)}>
            <Copy size={16} aria-hidden/>Copiar ficha completa
          </button>}
          {longMessage && <p className={s.warning}>La ficha es larga. Cópiala y pégala como mensaje aparte en el grupo si no aparece completa con los archivos.</p>}
        </div>
        {extension === "prepared" ? <div className={s.next} role="status">
          <strong>Continúa en WhatsApp Web</strong>
          <p>Busca {packet.number} en el grupo para evitar duplicados. Si aún no se compartió, pulsa <b>Adjuntar {packet.number}</b>. Revisa el mensaje y los dos archivos antes de pulsar <b>Enviar</b>.</p>
        </div> : hasExtension ? extension === "ready" && <p className={s.hint}>Revisa los archivos y pulsa <b>Enviar</b> en WhatsApp.</p> :
          preparing ? <p className={s.hint} role="status">Preparando archivos…</p> : nativeShare ? <>
            {fileButton}<p className={s.hint}>Elige WhatsApp, revisa los adjuntos y pulsa <b>Enviar</b>.</p>
          </> : <>
            {linkButton}<p className={s.hint}>{count ? "Los enlaces requieren iniciar sesión en Super." : "Revisa el mensaje antes de enviarlo."}</p>
          </>}
        <details className={s.options}>
          <summary>Otras formas de compartir <ChevronDown size={18} aria-hidden/></summary>
          {hasExtension && nativeShare && fileButton}
          {(hasExtension || nativeShare || preparing) && linkButton}
          <button type="button" onClick={()=>copy(true)}><Copy size={17} aria-hidden/>{count ? "Copiar texto y enlaces" : "Copiar texto"}</button>
          {count > 0 && (hasExtension || nativeShare || preparing) && <small>Para abrir los enlaces hay que iniciar sesión en Super.</small>}
        </details>
        {notice && <p className={s.hint} role="status">{notice}</p>}
      </>}
  </dialog>;
}
