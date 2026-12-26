"use client";

import { useId, useRef, useState } from "react";
import { MessageCircle, Phone, PhoneMissed, RefreshCw, Video, X } from "lucide-react";
import styles from "./MissedWebCalls.module.css";

type Attempt = {
  id: string;
  conversationId: string;
  video: boolean;
  startedAt: string;
  conversation: { contact: { name: string; phone: string | null } };
};

const dateFormat = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  dateStyle: "medium",
  timeStyle: "short",
});

export function MissedWebCalls({ href }: { href: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const loadingRef = useRef(false);
  const dialogId = useId();
  const [calls, setCalls] = useState<Attempt[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/admin/conversations/missed-calls", { cache: "no-store" });
      if (!response.ok) throw Error();
      setCalls(await response.json());
    } catch {
      setError("No se pudo consultar el historial. Intenta nuevamente.");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }

  function openHistory() {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    void load();
  }

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-controls={dialogId}
        onClick={openHistory}
      >
        <PhoneMissed size={16} aria-hidden="true" />
        <span>Llamadas perdidas</span>
      </button>

      <dialog
        ref={dialog}
        id={dialogId}
        className={styles.dialog}
        aria-labelledby={dialogId + "-title"}
      >
        <div className={styles.heading}>
          <span className={styles.headingIcon}><PhoneMissed size={22} aria-hidden="true" /></span>
          <div className={styles.headingText}>
            <h2 id={dialogId + "-title"}>Llamadas perdidas</h2>
            <span>Historial de Chat Web</span>
          </div>
          <button type="button" className={styles.close} aria-label="Cerrar historial de llamadas"
            onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.toolbar}>
          <span className={styles.count} role="status">
            {loading ? "Consultando llamadas…" : error ? "Historial no actualizado" :
              calls ? (calls.length === 100 ? "100 llamadas recientes" :
                calls.length === 1 ? "1 llamada registrada" : calls.length + " llamadas registradas") : "Historial"}
          </span>
          <button type="button" className={styles.refresh} disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" />
            Actualizar
          </button>
        </div>

        <div className={styles.body} aria-busy={loading}>
          {error && <div className={styles.error} role="alert">{error}</div>}
          {!loading && !error && calls?.length === 0 && (
            <div className={styles.empty}>
              <PhoneMissed size={30} aria-hidden="true" />
              <strong>No hay llamadas perdidas</strong>
              <span>Las llamadas no atendidas aparecerán aquí.</span>
            </div>
          )}
          {!!calls?.length && (
            <ul className={styles.list}>
              {calls.map(call => {
                const { name, phone } = call.conversation.contact;
                const CallIcon = call.video ? Video : Phone;
                const chatHref = href + "?chat=" + encodeURIComponent(call.conversationId);
                return (
                  <li className={styles.call} key={call.id}>
                    <div className={styles.contact}>
                      <span className={styles.callIcon}><CallIcon size={19} aria-hidden="true" /></span>
                      <div className={styles.details}>
                        <a className={styles.name} href={chatHref}>{name}</a>
                        <span className={styles.meta}>
                          {call.video ? "Videollamada" : "Voz"} · <time dateTime={call.startedAt}>{dateFormat.format(new Date(call.startedAt))}</time>
                        </span>
                      </div>
                    </div>
                    <div className={styles.actions}>
                      <a className={styles.chat} href={chatHref} aria-label={"Ver chat de " + name}>
                        <MessageCircle size={16} aria-hidden="true" /> Ver chat
                      </a>
                      {phone && /^\+?\d{9,16}$/.test(phone) && (
                        <a className={styles.callPhone} href={"tel:" + phone} aria-label={"Llamar al celular de " + name}>
                          <Phone size={16} aria-hidden="true" /> Llamar
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </dialog>
    </>
  );
}
