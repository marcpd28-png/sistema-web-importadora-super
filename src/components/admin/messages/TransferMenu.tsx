"use client";

import { CheckSquare, EllipsisVertical } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./TransferMenu.module.css";

export function TransferMenu({ disabled, onSelect }: { disabled?: boolean; onSelect: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div ref={root} className={styles.root} onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} type="button" className="icon-btn" aria-label="Más opciones de conversaciones"
        title="Más opciones" aria-expanded={open} aria-controls={id} disabled={disabled}
        onClick={() => setOpen(!open)}>
        <EllipsisVertical size={19} aria-hidden="true" />
      </button>
      <div id={id} className={styles.panel} hidden={!open}>
        <button type="button" disabled={disabled} onClick={() => { setOpen(false); onSelect(); }}>
          <CheckSquare size={16} aria-hidden="true" /> Seleccionar y transferir
        </button>
      </div>
    </div>
  );
}
