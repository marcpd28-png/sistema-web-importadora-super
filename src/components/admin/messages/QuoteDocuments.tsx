"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, Eye, FileText, Send } from "lucide-react";
import { quoteDocumentPath, quoteFilename } from "@/lib/quote-document";
import styles from "./advisor-catalog.module.css";

type Document = { id: string; number: string; total?: number };
type Order = { order: string; total: number; blocked: string };
type History = { documents: Document[]; pending: Order[] };
export type QuoteChat = { channel: "WEB" | "WHATSAPP" | "MESSENGER"; conversationId: string };
type Props = {
  chat: QuoteChat;
  customer: string;
  items?: { code: string; quantity: number; priceCents: number }[];
  prepared?: Document & { sent?: boolean };
  disabled: boolean;
  upload?: (file: File) => Promise<string>;
  send: (text: string, media?: string, type?: string) => Promise<void>;
  setBusy: (busy: boolean) => void;
  onSent?: () => void;
};
const endpoint = "/api/admin/conversations/erp-quote";
const currency = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });

export function QuoteDocuments({ chat, customer, items, prepared, disabled, upload, send, setBusy, onSent }: Props) {
  const [history, setHistory] = useState<History>();
  const [selectedDocument, setDocument] = useState<Document>();
  const document = prepared ?? selectedDocument;
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);
  const [sent, setSent] = useState(!!prepared?.sent);
  const lock = useRef<AbortController | null>(null);
  const available = useRef(!disabled);
  useEffect(() => {
    available.current = !disabled;
  }, [disabled]);
  useEffect(
    () => () => {
      lock.current?.abort();
    },
    [],
  );
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (disabled || lock.current) return;
    const ctrl = new AbortController();
    lock.current = ctrl;
    setBusy(true);
    setWorking(true);
    setStatus(label);
    try {
      await task(ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted)
        setStatus(
          e instanceof Error && e.name === "Error"
            ? e.message
            : "No se pudo completar. Revisa el chat y los documentos existentes antes de repetir.",
        );
    } finally {
      if (!ctrl.signal.aborted) {
        lock.current = null;
        setBusy(false);
        setWorking(false);
      }
    }
  }
  function refresh() {
    void run("Consultando cotizaciones…", async (signal) => {
      const res = await fetch(endpoint + "?" + new URLSearchParams(chat), {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "No se pudieron consultar las cotizaciones.");
      setHistory(result);
      setStatus("");
    });
  }
  function prepare(order?: string) {
    void run("Consultando el ERP…", async (signal) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...chat, ...(order ? { order } : { items }) }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
      });
      const result = await res.json();
      if (!res.ok || !result.id || !result.number)
        throw Error(result.error || "El ERP está procesando la cotización. Consulta de nuevo en unos instantes.");
      setDocument(result);
      setStatus("PDF preparado. Revisa el documento antes de enviarlo.");
    });
  }
  function deliver(doc: Document) {
    void run("Preparando el archivo…", async (signal) => {
      const url = quoteDocumentPath(doc.id);
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
      });
      if (!response.ok || response.headers.get("content-type") !== "application/pdf")
        throw Error("El PDF no está disponible. Vuelve a abrir este documento sin generar otro.");
      const blob = await response.blob();
      if (!blob.size || (await blob.slice(0, 5).text()) !== "%PDF-")
        throw Error("PDF no válido. Revisa la cotización.");
      signal.throwIfAborted();
      if (!available.current) throw Error("Comprueba la conversación antes de enviar.");
      let media = url;
      if (chat.channel === "MESSENGER") {
        if (!upload) throw Error("No se pudo iniciar el envío a Messenger.");
        if (blob.size > 5 * 1024 * 1024) throw Error("Este PDF supera el límite de 5 MB de Messenger.");
        media = await upload(new File([blob], quoteFilename(doc.number), { type: "application/pdf" }));
        if (!media) throw Error("Messenger no recibió el PDF.");
      }
      signal.throwIfAborted();
      setStatus("Enviando PDF…");
      await send("Cotización ERP " + doc.number, media, "DOCUMENT");
      if (signal.aborted) return;
      setSent(true);
      setStatus("PDF enviado al chat de " + customer + ".");
      onSent?.();
    });
  }
  const controls = (
    <div className={styles.quoteBox}>
      {document ? (
        <>
          <div className={styles.docLabel}>
            <FileText size={20} aria-hidden="true" />
            <strong>{document.number}</strong>
            {document.total != null && currency.format(document.total)}
          </div>
          <small>Para {customer}</small>
          <div className={styles.docLinks}>
            <a href={quoteDocumentPath(document.id)} target="_blank" rel="noreferrer">
              <Eye size={15} />
              Ver PDF
            </a>
            <a href={quoteDocumentPath(document.id) + "?download=1"} download>
              <Download size={15} />
              Descargar
            </a>
          </div>
          {sent ? <small>PDF enviado al cliente.</small> : (
            <button
              type="button"
              className={styles.primary}
              disabled={disabled || working}
              onClick={() => deliver(document)}
            >
              <Send size={16} />
              Enviar PDF al chat
            </button>
          )}
          {!items && !prepared && (
            <button
              type="button"
              disabled={working}
              onClick={() => {
                setDocument(undefined);
                setSent(false);
                refresh();
              }}
            >
              Volver a cotizaciones
            </button>
          )}
        </>
      ) : items ? (
        <button
          type="button"
          className={styles.primary}
          disabled={disabled || working || !items.length}
          onClick={() => prepare()}
        >
          <FileText size={16} />
          Preparar PDF del ERP
        </button>
      ) : (
        <>
          {history?.documents.map((doc) => (
            <button
              key={doc.id}
              type="button"
              disabled={disabled || working}
              onClick={() => {
                setDocument(doc);
                setStatus("");
              }}
            >
              {doc.number} · {currency.format(doc.total!)}
            </button>
          ))}
          {history?.pending.map((o) => (
            <div className={styles.quoteOrder} key={o.order}>
              <b>
                {o.order} · {currency.format(o.total)}
              </b>
              {o.blocked ? (
                <small>{o.blocked}</small>
              ) : (
                <button type="button" disabled={disabled || working} onClick={() => prepare(o.order)}>
                  Preparar PDF del pedido
                </button>
              )}
            </div>
          ))}
          {history && !history.documents.length && !history.pending.length && (
            <small>Sin cotizaciones en este chat. Selecciona productos para preparar una.</small>
          )}
          {disabled && <small>Toma el chat para consultar sus documentos.</small>}
          <button type="button" disabled={disabled || working} onClick={refresh}>
            Actualizar
          </button>
        </>
      )}
      {status && <small role="status">{status}</small>}
    </div>
  );
  if (items || prepared) return controls;
  return (
    <details
      className={styles.categoryShare}
      onToggle={(e) => {
        if (e.currentTarget.open && !document) refresh();
      }}
    >
      <summary>
        <FileText size={17} aria-hidden="true" />
        Cotizaciones ERP
        <ChevronDown size={16} className={styles.categoryChevron} />
      </summary>
      {controls}
    </details>
  );
}
