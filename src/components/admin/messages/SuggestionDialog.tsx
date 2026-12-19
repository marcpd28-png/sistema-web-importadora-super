"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { categories } from "@/lib/bot-studio/suggestions";
import type { CoachingContext } from "./InboxBotActions";
import { Dialog } from "./BotDialog";
import css from "./BotStudio.module.css";

export default function SuggestionDialog({ context, close }: { context: CoachingContext; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/asesor/sugerencias", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: context.channel,
          conversationId: context.conversationId,
          ...Object.fromEntries(new FormData(form)),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error(result.error || "No se pudo guardar la propuesta.");
      setConfirmation(result.duplicate ? "Esta propuesta ya estaba registrada." : "Propuesta enviada a administración.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Vuelve a intentarlo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Sugerir una mejora a Super Bot" onClose={close}>
      {confirmation ? (
        <section className={css.form}>
          <strong role="status"><Check size={18} /> {confirmation}</strong>
          <p>El bot sigue igual. El cliente no recibe esta propuesta.</p>
          <footer><button className={css.primary} onClick={close}>Listo</button></footer>
        </section>
      ) : (
        <form className={css.form} onSubmit={event => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}>
          <section className={css.info}>
            <b>En este chat</b>
            {context.question && <p>{context.question}</p>}
            <p><b>Respuesta actual</b> · {context.reply}</p>
            <small>Estos mensajes solo se muestran como referencia.</small>
          </section>
          <label>¿Qué se puede mejorar?
            <select name="category" required defaultValue="">
              <option disabled value="">Selecciona el tema</option>
              {Object.entries(categories).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
          <label>Pregunta de ejemplo
            <input name="question" required minLength={3} maxLength={160} placeholder="¿Hacen envíos a provincia?" />
          </label>
          <label>Respuesta sugerida
            <textarea name="reply" required minLength={3} maxLength={900} rows={4}
              placeholder="Escribe una respuesta que sirva para otros clientes." />
            <small>Omite nombres, direcciones, datos de contacto y precios fijos.</small>
          </label>
          <p>Solo administración podrá revisar y activar la respuesta. El cliente no recibirá ningún mensaje.</p>
          {error && <p className={css.error} role="alert">{error}</p>}
          <footer>
            <button type="button" onClick={close}>Cancelar</button>
            <button className={css.primary} disabled={busy}>{busy ? "Guardando…" : "Enviar a revisión"}</button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}
