"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { Download, Expand, X } from "lucide-react";
import styles from "./payment-sheet.module.css";
import { QuoteFile } from "./quote-file";
import { storePickup } from "@/lib/delivery-quote";
import { shippingPaymentMenu } from "@/lib/web-assistant-shortcuts";

type Props = {
  session: string; number: string; caption: string; reported?: boolean; additional?: boolean; requestErpQuote?: boolean; busy: boolean;
};
export function PaymentSheet(props:Props) {
  const [retry,setRetry]=useState(0);
  if (props.requestErpQuote && !props.reported)
    return <OrderQuote key={props.number} {...props} />;
  return <PaymentCard key={JSON.stringify([props.session,props.number,retry])} {...props} retry={()=>setRetry(n=>n+1)}/>;
}
function PaymentCard({ session, number, caption, reported, additional, busy, retry }:Props & {retry:()=>void}) {
  const proof = <PaymentProof session={session} number={number} busy={busy} additional={additional} />;
  if (reported) return <section className={styles.card} aria-label={"Comprobante del pedido " + number}>
    {additional ? <p role="status">{caption}</p> :
      <p>Registramos tu aviso de pago para {number}. Adjunta el comprobante para que el equipo verifique el abono.</p>}
    {proof}
  </section>;
  return <PaymentImage session={session} orderNumber={number} caption={caption} retry={retry}>{proof}</PaymentImage>;
}

export function PaymentImage({ session, orderNumber, caption, retry, children }: {
  session: string; orderNumber?: string; caption?: string; retry?: () => void; children?: ReactNode;
}) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  const alt = "QR de Yape y Plin y cuentas bancarias de Original J.J. S.A.C.";
  const filename = orderNumber ? "Pago-" + orderNumber + ".jpeg" : "QR-Importaciones-Super.jpeg";
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    const timer = window.setTimeout(() => { controller.abort(); setError(true); }, 15000);
    void (async () => {
      try {
        const res = await fetch("/api/shop-assistant/payment-sheet", {
          method: "POST", headers: { "x-web-session": session, ...(orderNumber
            ? { "x-order-number": orderNumber } : { "x-web-menu": shippingPaymentMenu.intent }) },
          cache: "no-store", redirect: "error", signal: controller.signal,
        });
        if (!res.ok || res.headers.get("content-type") !== "image/jpeg") throw new Error("unavailable");
        const image = await res.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(image);
        setSrc(url);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally { window.clearTimeout(timer); }
    })();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [orderNumber, session, attempt]);

  return <section className={orderNumber ? styles.card : `${styles.card} ${styles.menuImage}`} aria-label={orderNumber ? "Pago del pedido " + orderNumber : "QR de la tienda"}>
    {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_SUPERBOT_SHALOM === "1" &&
      <strong>Prueba local · No transfieras dinero</strong>}
    {error ? <><span role="status">{orderNumber ? `No se pudo abrir la ficha del pedido ${orderNumber}. Verifica el estado antes de pagar.` : "No se pudo cargar el QR de la tienda."}</span>
      <button type="button" onClick={retry ?? (() => { setError(false); setSrc(""); setAttempt(n => n + 1); })}>Volver a consultar</button>
      {children}</>
      : !src ? <span className={styles.loading} role="status">Abriendo la ficha de pago…</span> : <>
        {caption && <small>{caption.replace(storePickup.map, "")}</small>}
        {caption?.endsWith(storePickup.map) && <a href={storePickup.map} target="_blank" rel="noreferrer">Abrir en Google Maps ↗</a>}
        <button className={styles.photo} type="button" aria-label="Ampliar QR y cuentas" aria-haspopup="dialog"
          onClick={() => modal.current?.showModal()}>
          <Image unoptimized src={src} alt={alt} width={1024} height={1536} onError={() => setError(true)} />
          <span><Expand size={16} /> Ampliar</span>
        </button>
        <div className={styles.actions}>
          <a download={filename} href={src}><Download size={16} /> Guardar imagen</a>
        </div>
        {children}
        <dialog aria-label="QR y cuentas bancarias" ref={modal} className={styles.dialog}>
          <div className={styles.actions}>
            <a download={filename} href={src}><Download size={17} /> Guardar imagen</a>
            <button type="button" onClick={() => modal.current?.close()}><X size={18} /> Cerrar</button>
          </div>
          <Image unoptimized src={src} width={1024} height={1536} alt={alt} />
        </dialog>
      </>}
  </section>;
}

function OrderQuote(props: Props) {
  const { session, number, busy } = props;
  const [quote, setQuote] = useState<{ status: string; number?: string }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let attempts = 0;
    async function load() {
      try {
        const response = await fetch("/api/shop-assistant/order-quote", {
          method: "POST", headers: { "x-web-session": session, "x-order-number": number },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(50_000)]),
        });
        if (!response.ok) throw Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        setQuote(result);
        if (result.status === "PENDING") {
          if (++attempts < 10) timer = window.setTimeout(load, 4000);
          else setError("La confirmación del ERP está tardando más de lo habitual.");
        }
      } catch {
        if (!controller.signal.aborted) setError("La tienda está revisando la cotización del ERP.");
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [number, session, retry]);
  // Keep the document above the QR even before live history has caught up.
  if (quote?.status === "ERP_REGISTERED" && quote.number)
    return <>
      <QuoteFile session={session} order={number} number={quote.number}/>
      <PaymentCard {...props} retry={() => { setQuote(undefined); setRetry(n=>n+1); }} />
    </>;
  const review = quote?.status === "IN_REVIEW" || quote?.status === "ERROR";
  return <section className={styles.card}>
    <small role="status">{error || (review
      ? "Tu cotización está en revisión. Espera la confirmación del equipo antes de pagar."
      : "Preparando la cotización del ERP…")}</small>
    {error && <button type="button" onClick={() => { setError(""); setRetry(n=>n+1); }}>Consultar de nuevo</button>}
    {(error || review) && <PaymentProof session={session} number={number} busy={busy} />}
  </section>;
}

function PaymentProof({ session, number, busy, additional }: Pick<Props, "session" | "number" | "busy" | "additional">) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  const requestId = useRef("");
  const locked = useRef(false);
  async function upload(form: HTMLFormElement) {
    if (locked.current || busy) return;
    const data = new FormData(form);
    const image = data.get("proof");
    if (!(image instanceof File) || !image.size || image.size > 6 * 1024 * 1024 ||
        !/^image\/(jpeg|png|webp)$/.test(image.type)) {
      setError("Elige una imagen en formato JPG, PNG o WebP de hasta 6 MB.");
      return;
    }
    locked.current = true;
    requestId.current ||= crypto.randomUUID();
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/shop-assistant/photo", {
        method: "POST", body: image, signal: AbortSignal.timeout(45_000),
        headers: {
          "Content-Type": image.type, "x-web-session": session, "x-web-request-id": requestId.current,
          "x-order-number": number, "x-payment-method": String(data.get("method")),
        },
      });
      const result = await response.json();
      if (!response.ok || !result.message?.id) throw Error(result.error || "No se pudo enviar el comprobante.");
      setState("sent");
    } catch (error) {
      setError(error instanceof DOMException ? "La conexión tardó demasiado. Puedes volver a intentarlo." :
        error instanceof Error ? error.message : "No se pudo enviar el comprobante.");
      setState("idle");
    } finally {
      locked.current = false;
    }
  }
  if (state === "sent") return <p role="status">Comprobante enviado. El equipo verificará el abono antes de confirmar el pedido.</p>;
  if (!open) return <div className={styles.actions}>
    <button type="button" disabled={busy} onClick={() => setOpen(true)}>
      {additional ? "Adjuntar otro comprobante" : "Ya pagué"}
    </button>
  </div>;
  return <form className={styles.proof} onSubmit={event => { event.preventDefault(); void upload(event.currentTarget); }}>
    <p>Adjunta una foto legible del comprobante de {number}.</p>
    <fieldset disabled={state === "sending" || busy}>
      <label>Medio de pago
        <select name="method" required defaultValue="">
          <option value="" disabled>Selecciona el medio</option>
          <option>Yape</option><option>Plin</option><option>Transferencia</option>
          <option value="Deposito">Depósito en cuenta</option>
        </select>
      </label>
      <label>Comprobante<input name="proof" type="file" onChange={() => { requestId.current = ""; }} accept="image/jpeg,image/png,image/webp" required /></label>
      <div className={styles.actions}>
        <button type="submit">{state === "sending" ? "Enviando…" : "Enviar comprobante"}</button>
        <button type="button" onClick={() => { setOpen(false); setError(""); }}>Cancelar</button>
      </div>
    </fieldset>
    {error && <small role="alert">{error}</small>}
  </form>;
}
