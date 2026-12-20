"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Expand, X } from "lucide-react";
import styles from "./payment-sheet.module.css";

export function PaymentSheet({ session, number, caption, report, busy }: {
  session: string; number: string; caption: string; report: (text: string) => void; busy: boolean;
}) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  const alt = "QR de Yape y Plin y cuentas bancarias de Original J.J. S.A.C.";
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setError(false);
    setSrc("");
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
  }, [number, session, retry]);

  return <section className={styles.card} aria-label={"Pago del pedido " + number}>
    {error ? <><span role="status">No se pudo abrir la ficha del pedido {number}. Verifica el estado antes de pagar.</span>
      <button type="button" onClick={() => setRetry(n => n + 1)}>Volver a consultar</button></>
      : !src ? <span className={styles.loading} role="status">Abriendo la ficha de pago…</span> : <>
        <div>{caption}</div>
        <button className={styles.photo} type="button" aria-label="Ampliar QR y cuentas" aria-haspopup="dialog"
          onClick={() => modal.current?.showModal()}>
          <img src={src} alt={alt} width={1024} height={1536} onError={() => setError(true)} />
          <span><Expand size={16} /> Ampliar</span>
        </button>
        <div className={styles.actions}>
          <a download={"Pago-" + number + ".jpeg"} href={src}><Download size={16} /> Guardar imagen</a>
          <button type="button" disabled={busy} onClick={() => report("Ya pagué " + number)}>Ya pagué</button>
        </div>
        <small>Cuando pagues, pulsa «Ya pagué». El equipo verificará el abono y te avisaremos aquí.</small>
        <dialog aria-label="QR y cuentas bancarias" ref={modal} className={styles.dialog}>
          <div className={styles.actions}>
            <a download={"Pago-" + number + ".jpeg"} href={src}><Download size={17} /> Guardar imagen</a>
            <button type="button" onClick={() => modal.current?.close()}><X size={18} /> Cerrar</button>
          </div>
          <img src={src} width={1024} height={1536} alt={alt} />
        </dialog>
      </>}
  </section>;
}
