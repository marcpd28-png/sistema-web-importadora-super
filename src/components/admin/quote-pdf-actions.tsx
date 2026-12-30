"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, MessageCircle, Share2, X } from "lucide-react";
import { quoteDocumentPath, quoteFilename } from "@/lib/quote-document";
import type { quoteWhatsAppContact } from "@/lib/quote-whatsapp";
import { saleFile } from "@/lib/sale-share";
import s from "./quote-pdf-actions.module.css";

type Contact = NonNullable<ReturnType<typeof quoteWhatsAppContact>>;

function loadPdf(id: string, number: string, signal: AbortSignal) {
  return saleFile({ path: quoteDocumentPath(id), name: quoteFilename(number), kind: "PDF" }, signal);
}

function download(file: File) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function QuotePdfActions({ id, number, contact }: { id: string; number: string; contact: Contact | null }) {
  const url = quoteDocumentPath(id);
  const [showWhatsApp, setShowWhatsApp] = useState(false);
  const file = useRef<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function share() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (!file.current) {
        file.current = await loadPdf(id, number, AbortSignal.timeout(22000));
      }
      const payload = { files: [file.current], title: "Cotización " + number };
      if (!navigator.canShare?.(payload) || !navigator.share) {
        download(file.current);
        setMessage("El navegador no permite compartir archivos. Adjunta el PDF descargado en la conversación.");
        return;
      }
      await navigator.share(payload);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setMessage(
          file.current
            ? "Pulsa Compartir PDF otra vez o descarga el documento."
            : "No pudimos abrir el PDF del ERP. Vuelve a intentarlo sin generar otra cotización.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.actions}>
      <a className="button button-secondary" href={url} target="_blank" rel="noreferrer">
        <FileText size={16} /> Ver PDF ERP
      </a>
      <a className="button button-secondary" href={url + "?download=1"} download>
        <Download size={16} /> Descargar PDF
      </a>
      <button type="button" className="button button-primary" disabled={busy} onClick={() => void share()}>
        <Share2 size={16} /> {busy ? "Preparando…" : "Compartir PDF"}
      </button>
      {contact && (
        <button type="button" className={`button ${s.whatsapp}`} aria-haspopup="dialog"
          onClick={() => setShowWhatsApp(true)}>
          <MessageCircle size={16} aria-hidden /> WhatsApp personal
        </button>
      )}
      {showWhatsApp && contact && (
        <WhatsAppDialog id={id} number={number} contact={contact} close={() => setShowWhatsApp(false)} />
      )}
      {message && (
        <small role="status" style={{ flexBasis: "100%" }}>
          {message}
        </small>
      )}
    </div>
  );
}

function WhatsAppDialog({ id, number, contact, close }: {
  id: string; number: string; contact: Contact; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pdf, setPdf] = useState<File>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");

  // Prepare before the second tap so sharing and opening a tab both have user activation.
  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 22000);
    let active = true;
    loadPdf(id, number, controller.signal)
      .then(file => { if (active) setPdf(file); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [id, number, attempt]);

  async function shareFile(file: File) {
    setNotice("");
    try {
      await navigator.share({ files: [file] });
      dialog.current?.close();
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setNotice("No se pudo compartir el archivo. Descarga el PDF y adjúntalo en el chat.");
      }
    }
  }

  return (
    <dialog ref={dialog} className={s.dialog} onClose={close} aria-labelledby="quote-whatsapp-title" data-clarity-mask="true">
      <header>
        <h2 id="quote-whatsapp-title">WhatsApp personal</h2>
        <button type="button" aria-label="Cerrar" onClick={() => dialog.current?.close()}><X size={20} /></button>
      </header>
      <div className={s.details}>
        <strong>{contact.name} · {contact.phone}</strong>
        <span><FileText size={16} aria-hidden /> {quoteFilename(number)}</span>
      </div>
      {failed ? (
        <>
          <p role="alert">No se pudo obtener el PDF del ERP. Revisa tu sesión y vuelve a intentarlo.</p>
          <button type="button" className="button button-secondary"
            onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Reintentar</button>
        </>
      ) : !pdf ? <p role="status">Preparando el PDF del ERP…</p> : (
        <>
          <p>Se abrirá el chat del cliente en tu cuenta activa. Adjunta el PDF desde Descargas y pulsa Enviar.</p>
          <a className={`button ${s.whatsapp}`} href={contact.href} target="_blank" rel="noreferrer"
            onClick={() => download(pdf)}>
            <MessageCircle size={18} aria-hidden /> Descargar PDF y abrir chat
          </a>
          {typeof navigator.share === "function" && navigator.canShare?.({ files: [pdf] }) && (
            <>
              <p>También puedes compartir el PDF sin descargarlo. Elige WhatsApp y selecciona el contacto.</p>
              <button type="button" className="button button-secondary" onClick={() => void shareFile(pdf)}>
                <Share2 size={16} aria-hidden /> Compartir como archivo
              </button>
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </dialog>
  );
}
