"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Bot, Hand, Minus, Package, Plus, ShoppingCart, UserRound, Undo2 } from "lucide-react";

type PanelState = {
  collapsed: boolean;
  saving: boolean;
  failed: boolean;
  toggle: () => void;
  dismiss: () => void;
};
const PreferenceContext = createContext<PanelState | null>(null);
const PanelContext = createContext<PanelState | null>(null);

export function DeskPanelPreferences({ viewerId, initiallyCollapsed, children }: {
  viewerId: string;
  initiallyCollapsed: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    setCollapsed(!collapsed);
    try {
      const response = await fetch("/api/admin/conversations/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "customer-panel", viewerId, collapsed: !collapsed }),
        keepalive: true,
      });
      if (!response.ok || !(await response.json()).ok) throw Error();
    } catch {
      setCollapsed(collapsed);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PreferenceContext.Provider value={{ collapsed, saving, failed, toggle, dismiss: () => setFailed(false) }}>
      {children}
    </PreferenceContext.Provider>
  );
}

// Only the desktop rail inherits the preference. The mobile dialog always opens expanded.
export function DeskSidePanel({ children }: { children: ReactNode }) {
  const panel = useContext(PreferenceContext);
  return (
    <PanelContext.Provider value={panel}>
      {panel?.failed && <div className="messages-workspace-alert" role="alert">
        <span>No se pudo guardar la vista del panel. Inténtalo de nuevo.</span>
        <button type="button" className="icon-btn" aria-label="Cerrar aviso" onClick={panel.dismiss}>×</button>
      </div>}
      {children}
    </PanelContext.Provider>
  );
}

const tabs = [
  { id: "customer", label: "Cliente", Icon: UserRound },
  { id: "products", label: "Productos", Icon: Package },
  { id: "sale", label: "Venta", Icon: ShoppingCart },
] as const;

type Tab = typeof tabs[number]["id"];

export function DeskTabs(content: Record<Tab, ReactNode>) {
  const panel = useContext(PanelContext);
  const [tab, setTab] = useState<Tab>("customer");
  const collapsed = panel?.collapsed ?? false;
  const ToggleIcon = collapsed ? Plus : Minus;
  const label = collapsed ? "Mostrar panel del cliente" : "Ocultar panel del cliente";
  const active = tab === "products" && !content.products ? "customer" : tab;

  return <>
    <nav className="desk-tabs" aria-label="Herramientas del cliente">
      {!collapsed && tabs.map(({ id, label, Icon }) => id === "products" && !content.products ? null : (
        <button key={id} type="button" aria-pressed={active === id} onClick={event => {
          setTab(id);
          event.currentTarget.closest(".messages-customer-panel")?.scrollTo(0, 0);
        }}>
          <Icon size={16} aria-hidden />{label}
        </button>
      ))}
      {panel && (
        <button type="button" className="desk-panel-toggle" aria-expanded={!collapsed}
          aria-label={label} title={label} aria-disabled={panel.saving} aria-busy={panel.saving} onClick={panel.toggle}>
          <ToggleIcon size={18} aria-hidden />
        </button>
      )}
    </nav>
    {tabs.map(({ id }) => (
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
