"use client";

import { useRef, useState, useTransition } from "react";
import { CheckCheck, Undo2 } from "lucide-react";
import { unreadChanged } from "@/components/admin/messages/use-unread-counts";
import { manageShipmentAction } from "./actions";
import s from "./orders.module.css";

export function ManageButton({orderId, number, undoId, unpaid}: {
  orderId:string; number:string; undoId?:string; unpaid:boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const label = undoId ? "Deshacer" : "Gestionado";
  function confirm() {
    if (pending) return;
    setError("");
    start(async () => {
      try {
        const result = await manageShipmentAction(orderId, undoId ?? null);
        if (result.error) return setError(result.error);
        dialog.current?.close();
        window.dispatchEvent(new Event(unreadChanged));
      } catch {
        setError("No se pudo comprobar el cambio. Actualiza el listado antes de reintentar.");
      }
    });
  }
  return <>
    <button type="button" className={s.manage} data-undo={!!undoId} disabled={pending}
      aria-label={label+" · "+number} onClick={()=>{setError("");dialog.current?.showModal();}}>
      {undoId ? <Undo2 size={16}/> : <CheckCheck size={17}/>} {label}
    </button>
    <dialog className={s.confirm} ref={dialog} aria-label={label+" · "+number}
      onCancel={event=>{if(pending)event.preventDefault();}}>
      <h2>{undoId ? "¿Deshacer la gestión de" : "¿Ya enviaste el pedido"} {number}?</h2>
      <p>{undoId
        ? (unpaid ? "Se quitará la marca de envío gestionado. El pago seguirá por verificar." : "Se retirará la marca de gestión. El pago confirmado se conserva.")
        : (unpaid ? "Figurará en Vendido y seguirá en Abonos por verificar hasta que confirmes el pago." : "El pedido quedará registrado como gestionado en Vendido.")}</p>
      <p>Es un registro interno. El estado del pago se mantiene y el cliente no recibe mensajes.</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={pending} onClick={()=>dialog.current?.close()}>Cancelar</button>
        <button type="button" disabled={pending} onClick={confirm}>
          {pending ? "Guardando…" : undoId ? "Deshacer gestión" : "Sí, ya lo envié"}
        </button>
      </footer>
    </dialog>
  </>;
}
