"use client";

import { useEffect, useState } from "react";
import { webMoney } from "@/lib/web-order";

type Task = { id: string; kind: string; destination?:string; number?: string; reported?: boolean; subtotal?: number };
const url = "/api/admin/astra-quote";
export function QuoteTask({ channel, conversationId }: { channel: string; conversationId: string }) {
  const [task, setTask] = useState<Task | null>(null);
  const [message, setMessage] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const cents = /^\d{1,5}(?:[.,]\d{1,2})?$/.test(amount)
    ? Math.round(Number(amount.replace(",", ".")) * 100)
    : undefined;
  useEffect(() => {
    let live = true;
    async function load() {
      if (document.hidden) return;
      const res = await fetch(url + "?" + new URLSearchParams({ channel, conversationId }), {
        cache: "no-store",
      }).catch(() => null);
      if (!res?.ok) return;
      const row = await res.json().catch(() => null);
      if (live) setTask(row);
    }
    void load();
    const interval = setInterval(load, 20000);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, [channel, conversationId]);
  if (!task && !message) return null;
  const change=task?.kind==="pickup_shipping";
  const shipping = task?.kind === "shipping"||change;
  async function save() {
    if (busy || !task || (shipping && cents === undefined)) return;
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, conversationId, id: task.id, ...(shipping ? { cents } : {}) }),
      });
      const data = await res.json();
      setMessage(data.message || data.error);
      if (res.ok) {
        if(change)window.dispatchEvent(new Event("advisor-reminder"));
        setTask(null);
        setAmount("");
      }
    } catch {
      setMessage("Revisa el pedido antes de volver a intentar.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      style={{
        padding: "8px 12px",
        background: "#fff5d9",
        color: "#593800",
        display: "flex",
        alignItems: "center",
        gap: 8,
        flexWrap: "wrap",
        fontSize: 13,
      }}
    >
      {task && (
        <>
          <strong>
            {change ? "Marcó recojo y pidió envío · "+task.destination+" · "+(task.number||"Confirma qué pedido corresponde")+(task.reported?" · Pago reportado, no volver a cobrar":"") :shipping
              ? task.number + (task.destination?" · Destino "+task.destination:"") + " · Productos " + webMoney(task.subtotal!, "S/")
              : task.kind==="technical" ? "Consulta técnica · Verifica la función solicitada" : "Venta por cajón · Cotiza en este chat"}
          </strong>
          {shipping && (
            <label>
              Envío S/{" "}
              <input
                style={{ width: 85, padding: 5 }}
                inputMode="decimal"
                placeholder="Importe"
                maxLength={8}
                disabled={busy}
                value={amount}
                onChange={(e) => setAmount(e.currentTarget.value)}
              />
            </label>
          )}
          {shipping && !change && cents !== undefined && <strong>Total {webMoney(task.subtotal! + cents, "S/")}</strong>}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || (shipping && cents === undefined)}
            onClick={save}
          >
            {busy
              ? "Guardando…"
              : change?"Registrar flete aparte": !shipping
                ? "Marcar atendido"
                : task.reported
                  ? "Registrar envío sin cobrar"
                  : "Cotizar y enviar QR"}
          </button>
        </>
      )}
      {message && (
        <span role="status">
          {message}{" "}
          <button type="button" onClick={() => setMessage("")}>
            Cerrar
          </button>
        </span>
      )}
    </div>
  );
}
