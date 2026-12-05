"use client";

import Link from "next/link";
import { BookOpenText, FileText, MessagesSquare } from "lucide-react";
import { usePathname } from "next/navigation";
import styles from "./advisor-nav.module.css";
import { useUnreadCount } from "@/components/admin/messages/use-unread-count";

const links = [
  { href: "/asesor/catalogo", label: "Catálogo", icon: BookOpenText },
  { href: "/asesor/cotizaciones", label: "Cotizaciones", icon: FileText },
  { href: "/asesor/mensajes", label: "Mensajes", icon: MessagesSquare },
];

export function AdvisorNav() {
  const pathname = usePathname();
  const unread = useUnreadCount();
  return (
    <nav aria-label="Navegación de asesor" className={styles.nav}>
      {links.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link aria-current={active ? "page" : undefined} className={styles.link} data-active={active} href={href} key={href}>
            <span className={styles.icon}><Icon aria-hidden="true" size={20} /></span>
            <span>{label}</span>
            {href === "/asesor/mensajes" && unread > 0 && <span className="admin-nav-badge" aria-label={`${unread} sin leer`}>{unread}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
