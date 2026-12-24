"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Download, Expand, X } from "lucide-react";
import styles from "./payment-sheet.module.css";

type Props = {
  session: string; number: string; caption: string; reported?: boolean; requestErpQuote?: boolean; busy: boolean;
};
export function PaymentSheet(props:Props) {
  const [retry,setRetry]=useState(0);
  return <PaymentCard key={JSON.stringify([props.session,props.number,retry])} {...props} retry={()=>setRetry(n=>n+1)}/>;
}
function PaymentCard({ session, number, caption, reported, requestErpQuote, busy, retry }:Props & {retry:()=>void}) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const alt = "QR de Yape y Plin y cuentas bancarias de Original J.J. S.A.C.";
  useEffect(() => {
    if (reported) return;
    const controller = new AbortController();
    let url: string | undefined;
    const timer = window.setTimeout(() => { controller.abort(); setError(true); }, 15000);
    void (async () => {
      try {
        const res = await fetch("/api/shop-assistant/payment-sheet", {
          method: "POST", headers: { "x-web-session": session, "x-order-number": number },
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
  }, [number, session, reported]);

  if (reported) return <section className={styles.card} aria-label={"Comprobante del pedido " + number}>
    <p>Registramos tu aviso de pago para {number}. Adjunta el comprobante para que el equipo verifique el abono.</p>
    <PaymentProof session={session} number={number} busy={busy} />
  </section>;

  return <section className={styles.card} aria-label={"Pago del pedido " + number}>
    {requestErpQuote && <OrderQuote session={session} number={number} />}
    {error ? <><span role="status">No se pudo abrir la ficha del pedido {number}. Verifica el estado antes de pagar.</span>
      <button type="button" onClick={retry}>Volver a consultar</button>
      <PaymentProof session={session} number={number} busy={busy} /></>
      : !src ? <span className={styles.loading} role="status">Abriendo la ficha de pago…</span> : <>
        <small>{caption}</small>
        <button className={styles.photo} type="button" aria-label="Ampliar QR y cuentas" aria-haspopup="dialog"
          onClick={() => modal.current?.showModal()}>
          <Image unoptimized src={src} alt={alt} width={1024} height={1536} onError={() => setError(true)} />
          <span><Expand size={16} /> Ampliar</span>
        </button>
        <div className={styles.actions}>
          <a download={"Pago-" + number + ".jpeg"} href={src}><Download size={16} /> Guardar imagen</a>
        </div>
        <PaymentProof session={session} number={number} busy={busy} />
        <dialog aria-label="QR y cuentas bancarias" ref={modal} className={styles.dialog}>
          <div className={styles.actions}>
            <a download={"Pago-" + number + ".jpeg"} href={src}><Download size={17} /> Guardar imagen</a>
            <button type="button" onClick={() => modal.current?.close()}><X size={18} /> Cerrar</button>
          </div>
          <Image unoptimized src={src} width={1024} height={1536} alt={alt} />
        </dialog>
      </>}
  </section>;
}

function OrderQuote({ session, number }: Pick<Props, "session" | "number">) {
  const [quote, setQuote] = useState<{ status: string; number?: string }>();
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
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
        if (result.status === "PENDING" && ++attempts < 10) timer = window.setTimeout(load, 4000);
      } catch {
        if (!controller.signal.aborted) setError("La tienda está revisando la cotización del ERP.");
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [number, session]);
  async function download() {
    setDownloading(true);
    setError("");
    try {
      const response = await fetch("/api/shop-assistant/order-quote?pdf=1", {
        method: "POST", headers: { "x-web-session": session, "x-order-number": number },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok || response.headers.get("Content-Type") !== "application/pdf") throw Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "Cotizacion-" + number + ".pdf";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError("El PDF aún no está disponible. Intenta nuevamente."); }
    finally { setDownloading(false); }
  }
  return <div className={styles.actions}>
    {quote?.status === "ERP_REGISTERED" && quote.number ? <>
      <small>Cotización ERP {quote.number}</small>
      <button type="button" disabled={downloading} onClick={() => void download()}>
        <Download size={16} /> {downloading ? "Descargando…" : "Descargar cotización"}
      </button>
    </> : <small role="status">{quote?.status === "IN_REVIEW" ? "El equipo está revisando la cotización en el ERP." :
      error ? "" : "Consultando la cotización del ERP…"}</small>}
    {error && <small role="status">{error}</small>}
  </div>;
}

function PaymentProof({ session, number, busy }: Pick<Props, "session" | "number" | "busy">) {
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
    <button type="button" disabled={busy} onClick={() => setOpen(true)}>Ya pagué</button>
  </div>;
  return <form className={styles.proof} onSubmit={event => { event.preventDefault(); void upload(event.currentTarget); }}>
    <p>Adjunta una foto legible del comprobante de {number}.</p>
    <fieldset disabled={state === "sending" || busy}>
      <label>Medio de pago
        <select name="method" required defaultValue="">
          <option value="" disabled>Selecciona el medio</option>
          <option>Yape</option><option>Plin</option><option>Transferencia</option>
        </select>
      </label>
      <label>Comprobante<input name="proof" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
      <div className={styles.actions}>
        <button type="submit">{state === "sending" ? "Enviando…" : "Enviar comprobante"}</button>
        <button type="button" onClick={() => { setOpen(false); setError(""); }}>Cancelar</button>
      </div>
    </fieldset>
    {error && <small role="alert">{error}</small>}
  </form>;
}
