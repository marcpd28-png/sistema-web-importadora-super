"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  Bell, CheckCircle, Layers, MessagesSquare, Package, QrCode, SlidersHorizontal, Sparkles,
  Undo2, UserRound, X, type LucideIcon,
} from "lucide-react";
import { ShareCategoryCatalog } from "./AdvisorCatalog";
import type { AdvisorChatTool } from "./AdvisorTools";

export type MobileChatToolActions = {
  onCategories?: () => void;
  onProducts?: () => void;
  onAdvisorTool?: (tool: AdvisorChatTool) => void;
  showTemplates?: boolean;
  onSuggestion?: () => void;
  suggestionOpen?: boolean;
  onReturn?: () => void;
  onFinish?: () => void;
  busy?: boolean;
  extra?: ReactNode;
};

const advisorActions: [AdvisorChatTool, string, LucideIcon][] = [
  ["records", "Ficha, pedidos y posventa", UserRound],
  ["template", "Respuestas rápidas", MessagesSquare],
  ["payment", "QR y cuentas", QrCode],
  ["reminder", "Programar seguimiento", Bell],
];

export function MobileChatTools({
  onCategories, onProducts, onAdvisorTool, showTemplates = true, onSuggestion, suggestionOpen, onReturn, onFinish, busy, extra, children,
}: MobileChatToolActions & { children?: ReactNode }) {
  const menu = useRef<HTMLDialogElement>(null);
  const run = (action: () => void) => {
    menu.current?.close();
    action();
  };

  return (
    <>
      <button className="mobile-chat-tools-trigger" type="button" aria-haspopup="dialog"
        onClick={() => menu.current?.showModal()}>
        <SlidersHorizontal size={18} aria-hidden="true" />
        <span>Herramientas</span>
      </button>
      <dialog ref={menu} className="mobile-chat-sheet" aria-label="Herramientas del chat">
        <div className="mobile-inbox-dialog-heading">
          <h2>Herramientas</h2>
          <button className="mobile-inbox-icon" type="button" aria-label="Cerrar herramientas"
            onClick={() => menu.current?.close()}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="mobile-chat-sheet-actions">
          {onCategories && <button className="mobile-chat-catalog-action" type="button" onClick={() => run(onCategories)}>
            <Layers size={19} aria-hidden="true" /> Catálogo por categorías
          </button>}
          {onProducts && <button type="button" onClick={() => run(onProducts)}>
            <Package size={18} aria-hidden="true" /> Productos y ficha
          </button>}
          {onAdvisorTool && advisorActions.map(([tool, label, Icon]) => tool === "template" && !showTemplates ? null : (
            <button type="button" key={tool} onClick={() => run(() => onAdvisorTool(tool))}>
              <Icon size={18} aria-hidden="true" /> {label}
            </button>
          ))}
          {onSuggestion && <button type="button" onClick={() => run(onSuggestion)}>
            <Sparkles size={18} aria-hidden="true" /> {suggestionOpen ? "Ocultar sugerencia de Astra" : "Ver sugerencia de Astra"}
          </button>}
          {onFinish && <button type="button" disabled={busy} onClick={() => run(onFinish)}>
            <CheckCircle size={18} aria-hidden="true" /> Finalizar atención
          </button>}
          {onReturn && <button type="button" disabled={busy} onClick={() => run(onReturn)}>
            <Undo2 size={18} aria-hidden="true" /> Devolver a Superbot
          </button>}
        </div>
        {extra}
        {children && <details className="mobile-chat-sheet-details">
          <summary>Estado y asignación</summary>
          {children}
        </details>}
      </dialog>
    </>
  );
}

export function MobileCategoryCatalog({ onClose, disabled, blockedReason, send }: {
  onClose: () => void;
  disabled: boolean;
  blockedReason?: string;
  send: (text: string) => Promise<void>;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = panel.current;
    if (current && !current.open) current.showModal();
  }, []);

  return (
    <dialog ref={panel} className="mobile-chat-sheet mobile-chat-category" aria-label="Catálogo por categorías" onClose={onClose}>
      <div className="mobile-inbox-dialog-heading">
        <h2>Catálogo por categorías</h2>
        <button className="mobile-inbox-icon" type="button" aria-label="Cerrar catálogo"
          onClick={() => panel.current?.close()}><X size={20} aria-hidden="true" /></button>
      </div>
      <ShareCategoryCatalog expanded disabled={disabled} blockedReason={blockedReason} send={send} />
    </dialog>
  );
}
