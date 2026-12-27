"use client";

import { useCallback, useEffect, useState } from "react";
import type { MessengerControlState } from "@/lib/messenger-control";

export function MessengerControl({ conversationId, disabled, onBusyChange }: { conversationId: string; disabled: boolean; onBusyChange: (busy: boolean) => void }) {
  const [state, setState] = useState<MessengerControlState | null>(null);
  const [minutes, setMinutes] = useState("0");
  const [customMinutes, setCustomMinutes] = useState("30");
  const pauseMinutes = Number(minutes === "custom" ? customMinutes : minutes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/admin/social/messenger/control?conversationId=${conversationId}`, { cache: "no-store", signal });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    setState(body);
  }, [conversationId]);
  useEffect(() => {
    if (busy || disabled) return;
    const controller = new AbortController();
    const update = () => { if (!document.hidden) void refresh(controller.signal).catch(e => { if (!controller.signal.aborted) setError(e.message); }); };
    update();
    const timer = setInterval(update, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [refresh, busy, disabled]);
  async function change(action: "manual" | "meta") {
    setBusy(true); onBusyChange(true); setError("");
    try {
      const response = await fetch("/api/admin/social/messenger/control", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, action, minutes: action === "manual" ? pauseMinutes : 0, resumeTarget: "meta" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setState(body);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); onBusyChange(false); }
  }
  return <details className="messenger-control">
    <summary>Atención manual e IA de Meta · {state?.owner === "meta" ? "Control de Meta Business Agent" : state?.owner === "store" ? "Control de la tienda" : "Consultar estado"}</summary>
    <div className="messenger-control-content">
      <p>{state?.owner === "store" ? "Facebook confirma que la tienda tiene el control." : state?.owner === "meta" ? "Facebook confirma que Meta Business Agent tiene el control de esta conversación." : state?.owner === "other" ? "Otra aplicación tiene el control en Facebook." : "Control de Facebook pendiente de comprobar."}</p>
      <label>Reactivar la IA de Meta tras la pausa <select value={minutes} disabled={busy || disabled} onChange={e => setMinutes(e.target.value)}>
        <option value="0">Solo cuando yo lo active</option><option value="15">En 15 minutos</option><option value="30">En 30 minutos</option><option value="60">En 1 hora</option><option value="240">En 4 horas</option><option value="1440">En 24 horas</option><option value="custom">Tiempo personalizado</option>
      </select></label>
      {minutes === "custom" && <label>Minutos (1–10080)<input type="number" min="1" max="10080" value={customMinutes} disabled={busy || disabled} onChange={e => setCustomMinutes(e.target.value)} /></label>}
      <div className="messenger-control-actions"><button className="btn btn-outline" disabled={busy || disabled || !Number.isInteger(pauseMinutes) || pauseMinutes < (minutes === "custom" ? 1 : 0) || pauseMinutes > 10080} onClick={() => void change("manual")}>{busy ? "Aplicando…" : "Tomar conversación / pausar IA"}</button><button className="btn btn-outline" disabled={busy || disabled || !state?.metaAiAvailable} onClick={() => void change("meta")}>Activar IA de Meta ahora</button></div>
      {state?.resumeAt && <p>Reactivación de {state.resumeTarget === "meta" ? "la IA de Meta" : "bot de la tienda (programación anterior)"}: {new Date(state.resumeAt * 1000).toLocaleString("es-PE")}. Funciona aunque cierres esta página.</p>}
      <p>Una respuesta tuya cancela la reactivación programada. Puedes volver a programarla al terminar.</p>
      <p>El cambio afecta solo a esta conversación. La IA de Meta responde según los horarios e instrucciones que tengas configurados en Facebook. El bot de la tienda queda pausado para evitar respuestas simultáneas.</p>
      {(error || state?.error) && <p role="alert">{error || state?.error}</p>}
      <button className="btn btn-outline" disabled={busy} onClick={() => void refresh().then(() => setError("")).catch(e => setError(e.message))}>Actualizar estado</button>
    </div>
    <style jsx>{`.messenger-control{border-bottom:1px solid #dce5ef;background:#f6f9ff;font-size:12px;flex-shrink:0}.messenger-control summary{padding:10px 16px;cursor:pointer;font-weight:600}.messenger-control-content{padding:0 16px 12px;max-height:36vh;overflow:auto}.messenger-control-content p{margin:8px 0}.messenger-control-content label{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}.messenger-control-content select,.messenger-control-content input{padding:6px;border:1px solid #ccd6e4;border-radius:6px;max-width:100%}.messenger-control-actions{display:flex;gap:8px;flex-wrap:wrap}`}</style>
  </details>;
}
