"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import css from "./BotStudio.module.css";

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = el.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={el} className={css.dialog} aria-label={title} onCancel={onClose} onClick={event => event.stopPropagation()}>
      <header>
        <h2>{title}</h2>
        <button type="button" className={css.icon} aria-label="Cerrar" onClick={onClose}>
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
