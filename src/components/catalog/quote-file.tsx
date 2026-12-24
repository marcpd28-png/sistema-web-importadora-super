"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, LoaderCircle } from "lucide-react";
import { quoteFilename } from "@/lib/quote-document";
import styles from "./payment-sheet.module.css";

type QuoteFileProps = { session: string; number: string } & (
  | { id: string; order?: never }
  | { order: string; id?: never }
);
export function QuoteFile({ session, id, number, order }: QuoteFileProps) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [session, id, order]);
  async function download() {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setState("loading");
    try {
      const res = await fetch("/api/shop-assistant/order-quote?pdf=1", {
        method: "POST",
        headers: {
          "x-web-session": session,
          ...("string" === typeof id ? { "x-quote-message": id } : { "x-order-number": order }),
        },
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(22000)]),
        cache: "no-store",
      });
      if (!res.ok || res.headers.get("content-type") !== "application/pdf") throw Error();
      const file = await res.blob();
      if (abort.signal.aborted || !file.size) throw Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = quoteFilename(number);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setState("idle");
    } catch {
      if (!abort.signal.aborted) setState("error");
    } finally {
      controller.current = null;
    }
  }
  return (
    <div className={styles.document}>
      <FileText size={28} aria-hidden="true" />
      <div>
        <b>Cotización {number}</b>
        <small>PDF del ERP</small>
      </div>
      <button
        type="button"
        onClick={() => void download()}
        disabled={state === "loading"}
        aria-label={"Descargar cotización " + number}
      >
        {state === "loading" ? <LoaderCircle size={18} /> : <Download size={18} />}
        {state === "loading" ? "Descargando…" : "Descargar PDF"}
      </button>
      {state === "error" && <small role="alert">No se pudo descargar. Vuelve a intentarlo.</small>}
    </div>
  );
}
