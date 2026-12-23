"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DeskTabs } from "./DeskControls";
import { CrmDesk } from "./CrmDesk";
import { CustomerInfo } from "./CustomerPanel";
import { soles } from "@/lib/advisor-quote";
import styles from "./SocialInbox.module.css";

const url = "/api/admin/conversations/messenger-panel";
const stages = {
  PENDING: "Pendiente",
  PAID: "Pagado",
  SHIPPED: "Enviado",
  DELIVERED: "Entregado",
  CANCELED: "Cancelado",
  FAILED: "Fallido",
};
type Order = {
  id: string;
  number: string | null;
  status: keyof typeof stages;
  total: number;
  shipping: boolean;
  review: string | null;
  items: { name: string; code: string; quantity: number; total: number }[];
};
type Details = { orders: Order[]; advisor?: string; note: string };

export function MessengerCustomerPanel({
  chat,
  children,
}: {
  chat: {
    id: string;
    name: string;
    assignedAdvisorName?: string | null;
    needsReply?: boolean | null;
    botEnabled: boolean;
  };
  children: ReactNode;
}) {
  const [data, setData] = useState<Details>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        const r = await fetch(url + "?chat=" + encodeURIComponent(chat.id), {
          signal: ctrl.signal,
          cache: "no-store",
        });
        if (!r.ok) throw Error();
        const result = (await r.json()) as Details;
        if (!ctrl.signal.aborted) {
          setData(result);
          setError(false);
        }
      } catch {
        if (!ctrl.signal.aborted) setError(true);
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60000);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [chat.id, retry]);
  const note = draft ?? data?.note ?? "";
  async function save() {
    if (saving || !data) return;
    setSaving(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat: chat.id, note }),
      });
      if (!r.ok) throw Error();
      setDraft(note.trim());
      setNotice(note.trim() ? "Nota guardada" : "Nota eliminada");
    } catch {
      setNotice("No se guardó. Revisa tu acceso al chat e inténtalo otra vez.");
    } finally {
      setSaving(false);
    }
  }
  const advisor = chat.assignedAdvisorName || data?.advisor;
  return (
    <aside
      className={"messages-customer-panel " + styles.customerRail}
      aria-label="Cliente de Messenger"
    >
      <DeskTabs products={children} customer={<>
      <CustomerInfo
        contact={{ name: chat.name, tags: [] }}
        channel="MESSENGER"
        status={
          chat.needsReply
            ? "Por responder"
            : chat.botEnabled
              ? "Atención automática"
              : "Atención manual"
        }
        assignedUser={advisor ? { name: advisor } : null}
      />
      <div className={"panel-section " + styles.customerNotes}>
        <h4 className="panel-section-title">Notas</h4>
        <textarea
          disabled={!data || saving || error}
          aria-label="Nota interna de Messenger"
          maxLength={2500}
          rows={4}
          value={note}
          onChange={(e) => {
            setDraft(e.target.value);
            setNotice("");
          }}
          placeholder="Añadir una nota interna…"
        />
        <div>
          <small role="status">{notice || "Solo visible para ti"}</small>
          <button
            type="button"
            className="button button-primary"
            disabled={saving || !data || error || draft === undefined}
            onClick={save}
          >
            {saving ? "Guardando…" : "Guardar nota"}
          </button>
        </div>
      </div>
      </>} sale={<div className="panel-section">
        <h4 className="panel-section-title">Pedidos recientes</h4>
        <CrmDesk chat={{channel:"MESSENGER",conversationId:chat.id}}/>
        {error ? (
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            Volver a cargar los datos
          </button>
        ) : !data ? (
          "Consultando pedidos…"
        ) : data.orders.length ? (
          data.orders.map((o) => (
            <details key={o.id} className="web-recent-order">
              <summary>
                {o.number ?? "Pedido"} · {soles(o.total)}
              </summary>
              <p>
                {stages[o.status]}
                {o.status === "PENDING" && o.review
                  ? " · " + o.review + " por verificar"
                  : ""}
              </p>
              {o.shipping && o.status === "PENDING" && <p>Envío por cotizar</p>}
              {o.items.map((item, i) => (
                <p key={i}>
                  {item.quantity} × {item.name} ({item.code}) ·{" "}
                  {soles(item.total)}
                </p>
              ))}
            </details>
          ))
        ) : (
          <small>No hay pedidos registrados en este chat.</small>
        )}
      </div>}/>
    </aside>
  );
}
