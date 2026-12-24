"use client";

import { useRef, useState } from "react";
import { Download, FileText, Share2 } from "lucide-react";
import { quoteDocumentPath, quoteFilename } from "@/lib/quote-document";

export function QuotePdfActions({ id, number }: { id: string; number: string }) {
  const url = quoteDocumentPath(id);
  const file = useRef<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function share() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (!file.current) {
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(22000) });
        if (!response.ok || response.headers.get("content-type") !== "application/pdf") throw Error();
        file.current = new File([await response.blob()], quoteFilename(number), { type: "application/pdf" });
      }
      const payload = { files: [file.current], title: "Cotización " + number };
      if (!navigator.canShare?.(payload) || !navigator.share) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(file.current);
        link.download = file.current.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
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
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <a className="button button-secondary" href={url} target="_blank" rel="noreferrer">
        <FileText size={16} /> Ver PDF ERP
      </a>
      <a className="button button-secondary" href={url + "?download=1"} download>
        <Download size={16} /> Descargar PDF
      </a>
      <button type="button" className="button button-primary" disabled={busy} onClick={() => void share()}>
        <Share2 size={16} /> {busy ? "Preparando…" : "Compartir PDF"}
      </button>
      {message && (
        <small role="status" style={{ flexBasis: "100%" }}>
          {message}
        </small>
      )}
    </div>
  );
}
