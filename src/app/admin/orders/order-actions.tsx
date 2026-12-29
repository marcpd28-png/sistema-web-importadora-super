"use client";

import { SaleShareButton, showSaleShare } from "@/components/admin/messages/SaleShare";
import { useState, useTransition } from "react";
import { approveOrderAction, cancelOrderAction, markShippedAction, markDeliveredAction, saveAdminNotesAction } from "./actions";
import { CheckCircle, XCircle, Truck, Save, Loader2 } from "lucide-react";

type Props = {
  orderId: string;
  status: string;
  initialNotes: string | null;
  isTest?: boolean;
  linked?: boolean;
  quotePending?:boolean;
  totalCents: number;
};

export function OrderActions({ orderId, status, initialNotes, isTest = false, linked,quotePending,totalCents }: Props) {
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const amountCents = /^\d{1,10}(?:[.,]\d{1,2})?$/.test(amount) ? Math.round(Number(amount.replace(",", ".")) * 100) : 0;
  const [isPending, startTransition] = useTransition();
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; msg: string } | null>(null);

  const run = (action: () => Promise<{ error?: string; ok?: boolean }>, share = false) => {
    startTransition(async () => {
      try {
        const result = await action();
        if (result.error) { setFeedback({ type: "error", msg: result.error }); return; }
        if (share && result.ok) showSaleShare(orderId);
        setNotes("");
        setFeedback({ type: "success", msg: "Estado actualizado correctamente." });
      } catch {
        setFeedback({ type: "error", msg: "Error al actualizar. Intenta de nuevo." });
      }
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {linked && !isTest && ["PAID","SHIPPED","DELIVERED"].includes(status) && <SaleShareButton id={orderId} />}
      {/* Notes */}
      <div>
        <label style={{ fontSize: 13, fontWeight: 600, color: "#374151", display: "block", marginBottom: 6 }}>
          Añadir nota o referencia de revisión
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={linked ? "Nota interna sobre el pedido" : "Referencia del movimiento verificado en la cuenta receptora"}
          rows={3}
          maxLength={4000}
          disabled={isPending}
          style={{
            width: "100%", padding: "10px 12px", border: "1px solid #d1d5db",
            borderRadius: 8, fontSize: 13, resize: "vertical", boxSizing: "border-box",
          }}
        />
        <button
          className="button button-ghost button-chip"
          disabled={isPending}
          onClick={() => run(() => saveAdminNotesAction(orderId, notes))}
          style={{ marginTop: 6, fontSize: 12 }}
        >
          {isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Guardar notas
        </button>
      </div>

      {initialNotes && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{initialNotes}</p>}
      {isTest && <p role="status">Pedido de prueba: no cobrar ni despachar.</p>}
      {status === "PENDING" && !isTest && <p>Confirma el pago después de comprobar el abono en la cuenta receptora y escribir su referencia. El comprobante adjunto no acredita por sí solo el pago.</p>}
      {linked && !quotePending && status === "PENDING" && !isTest && <fieldset style={{ display: "grid", gap: 10, padding: 12 }}>
        <legend>Abono en la cuenta receptora</legend>
        <select aria-label="Medio de pago" value={method} onChange={e => setMethod(e.target.value)}>
          <option value="">Selecciona el medio verificado</option><option value="YAPE">Yape Empresa</option>
          <option value="PLIN">Plin</option>
          <option value="DEPOSITO">Depósito en cuenta</option>
          <option value="BCP">Transferencia a BCP</option>
          <option value="INTERBANK">Transferencia a Interbank</option>
          <option value="BANCO_NACION">Transferencia al Banco de la Nación</option>
          <option value="BBVA">Transferencia a BBVA</option>
          <option value="TRANSFERENCIA">Otra transferencia</option>
        </select>
        <label>Importe recibido en soles <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        {amountCents > 0 && <strong role="status">
          Total S/ {(totalCents / 100).toFixed(2)} · {amountCents === totalCents ? "Importe exacto" :
            (amountCents < totalCents ? "Falta S/ " : "Exceso S/ ") + (Math.abs(totalCents - amountCents) / 100).toFixed(2)}
        </strong>}
        <label>Número de operación <input autoComplete="off" maxLength={64} value={reference} onChange={e => setReference(e.target.value)} /></label>
        <small>Verifica el ingreso en la cuenta de la tienda. Usa la operación completa de 6 a 64 caracteres. Al confirmar se actualizará el chat y se registrará la revisión humana.</small>
      </fieldset>}
      {/* Action buttons */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {status === "PENDING" && !isTest && (
          <button
            className="button button-primary"
            disabled={isPending || quotePending || (!!linked && (!method || !amountCents || amountCents !== totalCents || !reference.trim()))}
            onClick={() => run(() => approveOrderAction(orderId, notes, linked ? { method, reference, amountCents } : undefined), !!linked)}
            style={{ background: "#10b981", borderColor: "#10b981", display: "flex", alignItems: "center", gap: 6 }}
          >
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
            ✓ Marcar como PAGADO
          </button>
        )}

        {status === "PAID" && !isTest && (
          <button
            className="button button-primary"
            disabled={isPending}
            onClick={() => run(() => markShippedAction(orderId, notes))}
            style={{ background: "#3b82f6", borderColor: "#3b82f6", display: "flex", alignItems: "center", gap: 6 }}
          >
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <Truck size={16} />}
            📦 Marcar como ENVIADO
          </button>
        )}

        {status === "SHIPPED" && !isTest && <button className="button button-primary" disabled={isPending} onClick={() => run(() => markDeliveredAction(orderId, notes))}>Marcar como ENTREGADO</button>}
        {["PENDING", "PAID", "FAILED"].includes(status) && (
          <button
            className="button"
            disabled={isPending}
            onClick={() => {
              if (confirm("¿Cancelar esta orden? Esta acción no se puede deshacer.")) {
                run(() => cancelOrderAction(orderId, notes));
              }
            }}
            style={{
              background: "#fff", border: "2px solid #ef4444", color: "#ef4444",
              display: "flex", alignItems: "center", gap: 6
            }}
          >
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <XCircle size={16} />}
            Cancelar orden
          </button>
        )}
      </div>

      {feedback && (
        <div style={{
          padding: "10px 14px", borderRadius: 8, fontSize: 13, fontWeight: 600,
          background: feedback.type === "success" ? "#f0fdf4" : "#fef2f2",
          border: `1px solid ${feedback.type === "success" ? "#86efac" : "#fca5a5"}`,
          color: feedback.type === "success" ? "#16a34a" : "#dc2626",
        }}>
          {feedback.msg}
        </div>
      )}
    </div>
  );
}
