"use client";

import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { Bot, Hand, Minus, Package, Plus, ShoppingCart, UserRound, Undo2 } from "lucide-react";
import { defaultDeskTabs, moveDeskTab, type DeskTab } from "@/lib/desk-tab-order";

type Preferences = {
  collapsed: boolean;
  order: DeskTab[];
};
type PanelState = Preferences & {
  saving: boolean;
  failed: boolean;
  toggle: () => void;
  reorder: (order: DeskTab[]) => void;
  dismiss: () => void;
};
const PreferenceContext = createContext<PanelState | null>(null);
const PanelContext = createContext<PanelState | null>(null);

export function DeskPanelPreferences({ viewerId, initial, children }: {
  viewerId: string;
  initial: Preferences;
  children: ReactNode;
}) {
  const [preferences, setPreferences] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(change: { collapsed: boolean } | { order: DeskTab[] }) {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    setPreferences({ ...preferences, ...change });
    const kind = "order" in change ? "customer-tabs" : "customer-panel";
    try {
      const response = await fetch("/api/admin/conversations/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, viewerId, ...change }),
        keepalive: true,
      });
      if (!response.ok || !(await response.json()).ok) throw Error();
    } catch {
      setPreferences(preferences);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PreferenceContext.Provider value={{
      ...preferences, saving, failed,
      toggle: () => save({ collapsed: !preferences.collapsed }),
      reorder: order => save({ order }),
      dismiss: () => setFailed(false),
    }}>
      {children}
    </PreferenceContext.Provider>
  );
}

// The mobile dialog shares the order but always opens expanded.
export function DeskSidePanel({ children }: { children: ReactNode }) {
  const panel = useContext(PreferenceContext);
  return (
    <PanelContext.Provider value={panel}>
      <PanelAlert panel={panel} />
      {children}
    </PanelContext.Provider>
  );
}

function PanelAlert({ panel }: { panel: PanelState | null }) {
  if (!panel?.failed) return null;
  return <div className="messages-workspace-alert" role="alert">
    <span>No se pudo guardar la vista del panel. Inténtalo de nuevo.</span>
    <button type="button" className="icon-btn" aria-label="Cerrar aviso" onClick={panel.dismiss}>×</button>
  </div>;
}

const tabs = {
  customer: { label: "Cliente", Icon: UserRound },
  products: { label: "Productos", Icon: Package },
  sale: { label: "Venta", Icon: ShoppingCart },
};
const hint = "Arrastra para cambiar el orden o usa Alt y las flechas izquierda o derecha.";

export function DeskTabs(content: Record<DeskTab, ReactNode>) {
  const panel = useContext(PanelContext);
  const preferences = useContext(PreferenceContext);
  const hintId = useId();
  const [tab, setTab] = useState<DeskTab>("customer");
  const order = preferences?.order ?? defaultDeskTabs;
  const visible = order.filter(id => id !== "products" || content.products);
  const gesture = useRef<{ pointer: number; start: number; slots: DOMRect[] } | null>(null);
  const dragged = useRef(false);
  const [preview, setPreview] = useState<{ id: DeskTab; target: DeskTab } | null>(null);
  const collapsed = panel?.collapsed ?? false;
  const ToggleIcon = collapsed ? Plus : Minus;
  const label = collapsed ? "Mostrar panel del cliente" : "Ocultar panel del cliente";
  const active = tab === "products" && !content.products ? "customer" : tab;
  const displayed = preview ? moveDeskTab(visible, visible, preview.id, preview.target) : visible;

  function move(from: DeskTab, to: DeskTab) {
    if (from === to || !visible.includes(from) || !visible.includes(to)) return;
    preferences?.reorder(moveDeskTab(order, visible, from, to));
  }

  function cancel() {
    gesture.current = null;
    setPreview(null);
  }

  return <>
    {!panel && <PanelAlert panel={preferences} />}
    <nav className="desk-tabs" aria-label="Herramientas del cliente">
      {!collapsed && visible.map(id => {
        const { label, Icon } = tabs[id];
        return <button key={id} type="button" aria-pressed={active === id}
          title={hint} aria-describedby={hintId} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
          style={preview ? { order: displayed.indexOf(id) } : undefined}
          data-dragging={preview?.id === id || undefined}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            dragged.current = false;
            if (!preferences || preferences.saving) return;
            const button = event.currentTarget;
            const buttons = button.parentElement!.querySelectorAll("button[aria-pressed]");
            const slots = Array.from(buttons, item => item.getBoundingClientRect());
            gesture.current = { pointer: event.pointerId, start: event.clientX, slots };
            button.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const drag = gesture.current;
            if (!drag || drag.pointer !== event.pointerId) return;
            if (!dragged.current && Math.abs(event.clientX - drag.start) < 7) return;
            dragged.current = true;
            const index = drag.slots.findIndex(slot => event.clientX < slot.right);
            const target = visible[index] ?? visible[visible.length - 1];
            if (target !== preview?.target) setPreview({ id, target });
          }}
          onPointerUp={event => {
            if (gesture.current?.pointer !== event.pointerId) return;
            if (preview) move(id, preview.target);
            cancel();
          }}
          onLostPointerCapture={cancel} onPointerCancel={cancel}
          onKeyDown={event => {
            if (event.key === "Escape") cancel();
            if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            const target = visible[visible.indexOf(id) + (event.key === "ArrowLeft" ? -1 : 1)];
            if (target && !gesture.current) {
              const button = event.currentTarget;
              move(id, target);
              requestAnimationFrame(() => button.focus({ preventScroll: true }));
            }
          }}
          onClick={event => {
            if (event.detail && dragged.current) return;
            setTab(id);
            event.currentTarget.closest(".messages-customer-panel")?.scrollTo(0, 0);
          }}>
          <Icon size={16} aria-hidden />{label}
        </button>;
      })}
      {panel && (
        <button type="button" className="desk-panel-toggle" aria-expanded={!collapsed}
          aria-label={label} title={label} aria-disabled={panel.saving} aria-busy={panel.saving} onClick={panel.toggle}>
          <ToggleIcon size={18} aria-hidden />
        </button>
      )}
    </nav>
    <span id={hintId} className="sr-only">{hint}</span>
    <span className="sr-only" role="status">{visible.map(id => tabs[id].label).join(", ")}</span>
    {defaultDeskTabs.map(id => (
      <div key={id} hidden={collapsed || active !== id}>{content[id]}</div>
    ))}
  </>;
}

export function DeskControl({manual,automatic,busy,owner,canJoin,shared,onTake,onReturn,onFinish}:{
  manual:boolean;automatic:boolean;busy:boolean;owner?:string;canJoin?:boolean;shared?:boolean;
  onTake:()=>void;onReturn:()=>void;onFinish?:()=>void;
}){
  return <div className="desk-control">
    <span className="desk-bot">{manual||owner?<UserRound size={20}/>:<Bot size={21}/>}</span>
    <div role="status"><strong>{shared?"Atención compartida con "+owner:manual?"Tú atiendes":owner?"Atiende "+owner:automatic?"Superbot activo":"Requiere atención"}</strong>
      <small>{manual||shared?"Superbot en pausa":canJoin?"Puedes responder sin cambiar la asignación.":owner?"Revisa la asignación":automatic?"Toma el chat para responder tú.":"La respuesta automática está en pausa."}</small></div>
    {manual && onFinish && <button type="button" className="btn btn-outline" disabled={busy} onClick={onFinish}>Finalizar atención</button>}
    {!shared && <button type="button" className={manual?"btn btn-outline":"btn btn-primary"} disabled={busy || (!!owner && !canJoin)} onClick={manual?onReturn:onTake}>
      {manual?<Undo2 size={16}/>:<Hand size={16}/>}{busy?"Espera…":manual?"Devolver a Superbot":owner&&!canJoin?"En atención":"Tomar chat"}
    </button>}
  </div>;
}
