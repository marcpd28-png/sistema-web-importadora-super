import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import styles from "./WhatsAppDraft.module.css";

export function WhatsAppDraft({ conversationId, messageId, onUse }: {
  conversationId: string;
  messageId: string;
  onUse: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function generate() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/conversations/${encodeURIComponent(conversationId)}/whatsapp-draft`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }), signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || !data.text) {
        setError(data.error || "No hay un borrador disponible.");
      } else setText(data.text);
    } catch {
      if (!controller.signal.aborted) setError("Revisa tu conexión y vuelve a intentarlo.");
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return <div className={styles.draft}>
    {text ? <>
      <p role="status">{text}</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => onUse(text)}>Usar borrador</button>
        <button type="button" onClick={() => setText("")}>Descartar</button>
      </div>
    </> : <button type="button" disabled={busy} onClick={() => void generate()}>
      {busy ? <Loader2 aria-hidden size={15} className="animate-spin" /> : <Sparkles aria-hidden size={15} />}
      {busy ? "Preparando borrador…" : "Sugerir con Astra"}
    </button>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
