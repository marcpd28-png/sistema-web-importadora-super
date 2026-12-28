"use client";

import { useEffect, useState } from "react";
import { MessageCircle, TriangleAlert } from "lucide-react";
import type { whatsAppUsage } from "@/lib/ycloud-usage";
import styles from "./WhatsAppUsage.module.css";

type Usage = NonNullable<Awaited<ReturnType<typeof whatsAppUsage>>>;

export function WhatsAppUsage() {
  const [usage, setUsage] = useState<Usage | null>();
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const response = await fetch("/api/admin/whatsapp/usage", {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setUsage(data);
      } catch {
        if (!controller.signal.aborted) setUsage(null);
      } finally { busy = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const exhausted = usage?.botPaused;
  const low = usage && usage.remaining <= 100;
  return (
    <header className={styles.bar} data-whatsapp-usage data-state={exhausted ? "empty" : low ? "low" : "normal"}>
      <div className={styles.brand}>
        <MessageCircle size={17} aria-hidden />
        <strong>WhatsApp oficial</strong>
      </div>
      <div className={styles.details} role="status">
        {!usage ? (
          <span>{usage === null ? "Cupo mensual no disponible" : "Consultando cupo…"}</span>
        ) : (
          <>
            <span className={styles.month}>{usage.month}</span>
            <span>{usage.estimated ? "≈ " : ""}{usage.used} de 1,000 gratis usados</span>
            <progress aria-label="Mensajes de servicio gratuitos utilizados" value={usage.used} max={usage.limit} />
            <strong className={styles.left}>
              {low && <TriangleAlert size={14} aria-hidden />}
              {usage.available} disponibles
            </strong>
          </>
        )}
      </div>
      {usage && (exhausted || !usage.sendingConfigured) && (
        <div className={styles.warning} role="status">
          El cupo se renueva el {new Date(usage.resetsAt).toLocaleDateString("es-PE", {
            day: "numeric", month: "long", timeZone: "America/Lima",
          })} a las 00:00 (hora de Lima).{" "}
          {usage.sendingConfigured
            ? "El bot está pausado por el cupo mensual. Las respuestas manuales siguen disponibles."
            : "Los envíos por YCloud están sin configurar."}
        </div>
      )}
      {usage && usage.failures>=2 && (
        <div className={styles.warning} role="alert">
          {usage.failures===50?"Al menos ":""}{usage.failures} envíos fallidos consecutivos en las últimas 24 h.{" "}
          {usage.billing?"YCloud reporta un problema de saldo.":"Revisa YCloud, el saldo y los chats sin respuesta."}
        </div>
      )}
    </header>
  );
}
