"use client";

import { useRef, useState, useTransition } from "react";
import { Archive, ArchiveRestore, ChevronDown, Eye, Pencil, X } from "lucide-react";
import dynamic from "next/dynamic";
import { unreadChanged } from "@/components/admin/messages/use-unread-counts";
import { quoteDocumentPath } from "@/lib/quote-document";
import { webMoney } from "@/lib/web-order";
import { readPaymentQuote } from "./payment-quote";
import { movePaymentAction } from "./actions";
import s from "./orders.module.css";

const WebQuoteEditor = dynamic(() => import("@/components/admin/messages/WebQuoteEditor").then(m => m.WebQuoteEditor));
const ChatPaymentReview = dynamic(() => import("@/components/admin/messages/WebPaymentReview").then(m => m.ChatPaymentReview));

type Props = {
  orderId: string;
  number: string;
  customer: string;
  channel: string;
  conversationId: string;
  receiptId: string;
  reviewId?: string;
  proofCount: number;
  advisor: boolean;
  manage?: React.ReactNode;
};

export function PaymentTools({ orderId, number, customer, channel, conversationId, receiptId, reviewId, proofCount, advisor, manage }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLDialogElement>(null);
  const requestId = useRef(0);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof readPaymentQuote>>>();
  const [reviewing, setReviewing] = useState(false);
  const label = reviewId ? "Restaurar" : "Archivar";
  const total = quote?.lines.reduce((sum, line) => sum + (line.cents ?? 0), 0);
  const money = (cents: number) => webMoney(cents, "S/");

  async function view(review: boolean) {
    const request = ++requestId.current;
    setQuote(undefined);
    setReviewing(review);
    preview.current?.showModal();
    const result = await readPaymentQuote(orderId, review).catch(() => null);
    if (request === requestId.current) setQuote(result);
  }

  function submit(form: FormData) {
    if (pending) return;
    setError("");
    start(async () => {
      try {
        const result = await movePaymentAction(reviewId
          ? { action: "restore", orderId, reviewId }
          : { action: "archive", orderId, reason, detail: form.get("detail") ?? "", proofCount });
        if (result.error) return setError(result.error);
        dialog.current?.close();
        window.dispatchEvent(new Event(unreadChanged));
      } catch {
        setError("No se pudo comprobar el cambio. Actualiza la lista antes de reintentar.");
      }
    });
  }

  return <>
    {advisor && !reviewId && <button className={s.reviewButton} type="button" onClick={() => void view(true)}
      aria-label={"Revisar abono " + number}>Revisar</button>}
    <details className={s.tools}>
      <summary aria-label={"Más acciones · " + number}>Más <ChevronDown size={15}/></summary>
      <div className={s.quoteButtons}>
        {manage}
        <button type="button" onClick={() => void view(false)} aria-label={"Ver cotización · " + number}>
          <Eye size={16} /> Ver cotización
        </button>
        <button type="button" onClick={() => setEditing(true)} aria-label={"Editar cotización · " + number}>
          <Pencil size={16} /> Editar cotización
        </button>
        <button type="button" className={s.move} data-restore={!!reviewId} aria-label={label + " · " + number}
          onClick={() => { setError(""); setReason(""); dialog.current?.showModal(); }}>
          {reviewId ? <ArchiveRestore size={16} /> : <Archive size={16} />} {label}
        </button>
      </div>
    </details>
    {editing && <WebQuoteEditor channel={channel} conversationId={conversationId} receiptId={receiptId}
      customer={customer} disabled={false} onClose={() => setEditing(false)} />}
    <dialog ref={preview} className={s.confirm + " " + s.preview} onClose={() => setReviewing(false)}
      aria-label={(reviewing ? "Revisar abono " : "Cotización ") + number}>
      <header><h2>{reviewing ? "Revisar abono" : "Cotización"} · {number}</h2>
        <button type="button" aria-label="Cerrar" onClick={() => preview.current?.close()}><X size={18} /></button>
      </header>
      <strong>{customer}</strong>
      {quote === undefined ? <p role="status">Cargando…</p> : !quote ? <p role="alert">No se pudo consultar el pedido. Actualiza la lista.</p> : <>
        <p>{quote.label}</p>
        {quote.lines.map((line, i) => <div className={s.line} key={i}>
          <div>{line.name}<small>{line.code} · {line.quantity} × {line.tier}</small></div>
          <strong>{line.cents === null ? "Sin precio" : money(line.cents)}</strong>
        </div>)}
        {total !== undefined && quote.lines.length > 0 && quote.lines.every(line => line.cents !== null) &&
          <p>Total de productos <strong>{money(total)}</strong></p>}
        {quote.documents.map(doc => <a key={doc.id} target="_blank" rel="noreferrer" href={quoteDocumentPath(doc.id)}>
          Ver PDF {doc.original ? "original" : "editado"} · {doc.number}
        </a>)}
        {reviewing && <>
          <p>{proofCount ? "Para verificar el abono debes estar atendiendo el chat y comprobar el ingreso en la cuenta de la tienda." :
            "Falta el comprobante. Solicítalo en el chat antes de verificar el abono."}</p>
          {(channel === "WEB" || channel === "MESSENGER" || channel === "WHATSAPP") && proofCount > 0 &&
            <ChatPaymentReview channel={channel} conversationId={conversationId} orderId={orderId} />}
        </>}
      </>}
    </dialog>
    <dialog ref={dialog} aria-label={label + " · " + number} className={s.confirm}
      onCancel={e => { if (pending) e.preventDefault(); }}>
      <form onSubmit={e => { e.preventDefault(); submit(new FormData(e.currentTarget)); }}>
        <h2>{reviewId ? "¿Restaurar el aviso" : "¿Archivar el aviso"} {number}?</h2>
        <p>{reviewId ? "Volverá a Abonos por verificar." : "Pasará a Pagos no completados. Se conservarán el pedido y los comprobantes."}</p>
        {!reviewId && <label className={s.reason}>Motivo
          <select required value={reason} onChange={e => setReason(e.target.value)}>
            <option value="" disabled>Selecciona un motivo</option>
            <option>No pagó</option><option>Imagen equivocada</option><option>Sin archivo</option><option>Otro</option>
          </select>
          {reason === "Otro" && <input name="detail" aria-label="Otro motivo" required maxLength={250} placeholder="Escribe el motivo" />}
        </label>}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancelar</button>
          <button type="submit" disabled={pending}>{pending ? "Guardando…" : reviewId ? "Restaurar" : "Mover a no completados"}</button>
        </footer>
      </form>
    </dialog>
  </>;
}
