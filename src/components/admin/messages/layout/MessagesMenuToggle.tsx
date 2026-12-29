"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState } from "react";

const storageKey = "messages-sidebar-hidden";

export function MessagesMenuToggle() {
  const [hidden, setHidden] = useState(false);
  const label = hidden ? "Mostrar menú" : "Ocultar menú";
  const Icon = hidden ? PanelLeftOpen : PanelLeftClose;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        setHidden(localStorage.getItem(storageKey) === "true");
      } catch {
        // Storage is optional in private browsing.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function toggle() {
    setHidden(!hidden);
    try {
      localStorage.setItem(storageKey, String(!hidden));
    } catch {
      // Keep the current view usable without persistence.
    }
  }

  return (
    <button
      type="button"
      className="desk-options messages-menu-toggle"
      aria-controls="admin-sidebar-navigation"
      aria-expanded={!hidden}
      aria-label={label}
      title={label}
      onClick={toggle}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
