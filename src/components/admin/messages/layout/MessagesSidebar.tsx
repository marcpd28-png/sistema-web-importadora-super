"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Activity, Sparkles, Bug, FileCode2, Inbox, ListChecks, MessageCircleMore, Settings, Users, Zap } from "lucide-react";
import { messageChannelLinks, type ChannelLink } from "../channel-navigation";
import { useUnreadCounts } from "../use-unread-counts";
import { MessagesMenuToggle } from "./MessagesMenuToggle";

const navItems: ChannelLink[] = [
  { label: "Bandeja", href: "/admin/mensajes", icon: Inbox },
  ...messageChannelLinks("admin"),
  { label: "Entrenar Superbot", href: "/admin/mensajes/astra", icon: Sparkles },
  { label: "Automatizaciones", href: "/admin/mensajes/automatizaciones", icon: Zap },
  { label: "Plantillas", href: "/admin/mensajes/plantillas", icon: FileCode2 },
  { label: "Contactos", href: "/admin/mensajes/contactos", icon: Users },
  { label: "Actividad", href: "/admin/mensajes/actividad", icon: Activity },
  { label: "Correcciones", href: "/admin/mensajes/correcciones", icon: ListChecks },
  { label: "Comentarios de Facebook", href: "/admin/mensajes/facebook-comentarios", icon: MessageCircleMore },
  { label: "Simulador", href: "/admin/mensajes/simulador", icon: Bug },
  { label: "Configuración", href: "/admin/mensajes/configuracion", icon: Settings },
];

export function MessagesSidebar() {
  const pathname = usePathname();
  const unread = useUnreadCounts();
  const tools=useRef<HTMLDialogElement>(null);
  const activeLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    tools.current?.close();
    activeLink.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  return (
    <header className="messages-app-navigation">
      {pathname.startsWith("/admin/") && <MessagesMenuToggle />}
      <div className="messages-app-navigation-title">
        <span className="messages-app-navigation-icon" aria-hidden="true">
          <MessageCircleMore size={20} />
        </span>
        <div>
          <p>Atención al cliente</p>
          <h2>Centro de Mensajes</h2>
        </div>
      </div>
      <nav aria-label="Secciones del Centro de Mensajes" className="messages-app-sidebar-nav">
        {navItems.slice(0,5).map((item) => {
          const isActive = pathname === item.href || (item.href !== "/admin/mensajes" && pathname.startsWith(item.href + "/"));
          const count = item.unreadKey ? unread[item.unreadKey] : 0;

          return (
            <Link
              key={item.href}
              ref={isActive ? activeLink : undefined}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`messages-app-sidebar-link ${isActive ? "is-active" : ""}`}
            >
              <item.icon size={18} aria-hidden="true" />
              <span>{item.label}</span>
              {count > 0 && <span className="admin-nav-badge" aria-label={`${count} sin leer`}>{count > 99 ? "99+" : count}</span>}
            </Link>
          );
        })}
      </nav>
      <button className="desk-options" type="button" aria-haspopup="dialog" aria-label="Superbot y administración" onClick={()=>tools.current?.showModal()}>
        <Settings size={17}/><span>Herramientas</span>
      </button>
      <dialog className="desk-settings" aria-label="Herramientas" ref={tools}>
        <div><h2>Herramientas</h2><button type="button" className="btn btn-outline" onClick={()=>tools.current?.close()}>Cerrar</button></div>
        {["Superbot","Administración"].map((name,i)=><section key={name}>
          <h3>{name}</h3>
          {navItems.slice(5).filter(item=>["astra","automatizaciones","correcciones","simulador"].includes(item.href.split("/").at(-1)!)===(i===0)).map(item=>
            <Link key={item.href} href={item.href} onClick={()=>tools.current?.close()} aria-current={pathname===item.href?"page":undefined}><item.icon size={18}/>{item.label}</Link>)}
        </section>)}
      </dialog>
    </header>
  );
}
