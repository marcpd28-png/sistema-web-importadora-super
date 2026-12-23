"use client";

import Link from "next/link";
import { BookOpenText, FileText, House, MessagesSquare } from "lucide-react";
import { usePathname } from "next/navigation";
import styles from "./advisor-nav.module.css";
import { useUnreadCounts } from "@/components/admin/messages/use-unread-counts";

const links = [
  { href: "/asesor", label: "Mi día", icon: House },
  { href: "/asesor/mensajes", label: "Mensajes", icon: MessagesSquare },
  { href: "/asesor/catalogo", label: "Catálogo", icon: BookOpenText },
  { href: "/asesor/cotizaciones", label: "Cotizaciones", icon: FileText },
];

export function AdvisorNav() {
  const pathname = usePathname();
  const unread = useUnreadCounts();
  return (
    <nav aria-label="Navegación de asesor" className={styles.nav}>
      {links.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== "/asesor" && pathname.startsWith(`${href}/`));
        const count = href === "/asesor/mensajes" ? unread.total : 0;
        return (
          <Link aria-current={active ? "page" : undefined} className={styles.link} data-active={active} href={href} key={href}>
            <span className={styles.icon}><Icon aria-hidden="true" size={20} /></span>
            <span className={styles.label}>{label}</span>
            {count > 0 && <span className="admin-nav-badge" aria-label={`${count} sin leer`}>{count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
