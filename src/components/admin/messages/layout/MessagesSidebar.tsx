"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Inbox, Zap, FileCode2, Users, Activity, Settings, Bug, MessageCircleMore, MessageSquareText, Send } from "lucide-react";

export function MessagesSidebar() {
  const pathname = usePathname();

  const navItems = [
    { name: "Bandeja", href: "/admin/mensajes", icon: Inbox, exact: true },
    { name: "Telegram", href: "/admin/mensajes/telegram", icon: Send, exact: true },
    { name: "Messenger", href: "/admin/mensajes/messenger", icon: MessageCircleMore, exact: true },
    { name: "Comentarios FB", href: "/admin/mensajes/facebook-comentarios", icon: MessageSquareText, exact: true },
    { name: "Instagram", href: "/admin/mensajes/instagram", icon: MessageCircleMore, exact: true },
    { name: "TikTok", href: "/admin/mensajes/tiktok", icon: MessageCircleMore, exact: true },
    { name: "Automatizaciones", href: "/admin/mensajes/automatizaciones", icon: Zap, exact: false },
    { name: "Plantillas", href: "/admin/mensajes/plantillas", icon: FileCode2, exact: false },
    { name: "Contactos", href: "/admin/mensajes/contactos", icon: Users, exact: false },
    { name: "Actividad", href: "/admin/mensajes/actividad", icon: Activity, exact: false },
    { name: "Simulador", href: "/admin/mensajes/simulador", icon: Bug, exact: false },
    { name: "Configuración", href: "/admin/mensajes/configuracion", icon: Settings, exact: false },
    { name: "Super Bot", href: "/admin/mensajes/ia", icon: Zap, exact: true },
  ];

  return (
    <header className="messages-app-navigation">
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
        {navItems.map((item) => {
          const isActive = (item.href === "/admin/mensajes/facebook-comentarios" && pathname === "/vista-local/comentarios-facebook") || (item.exact
            ? pathname === item.href
            : pathname.startsWith(item.href));

          return (
            <Link
              key={item.name}
              href={pathname === "/vista-local/comentarios-facebook" && item.href === "/admin/mensajes/facebook-comentarios" ? pathname : item.href}
              aria-current={isActive ? "page" : undefined}
              className={`messages-app-sidebar-link ${isActive ? "is-active" : ""}`}
            >
              <item.icon size={18} />
              <span>{item.name}</span>
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
