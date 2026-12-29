"use client";

import { BookOpenText, ClipboardCheck, FileText, House, Menu, MessagesSquare, PackageSearch, ShoppingBag, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { advisorMobileDayHref } from "@/lib/advisor-navigation";

type SidebarDestination = {
  href: string;
  label: string;
  icon: LucideIcon;
  requiresMessagingAccess?: boolean;
};

const defaultDestinations: SidebarDestination[] = [
  { href: "/admin", label: "Inicio", icon: House },
  { href: "/admin/products", label: "Productos", icon: PackageSearch },
  { href: "/admin/mensajes", label: "Mensajes", icon: MessagesSquare, requiresMessagingAccess: true },
  { href: "/admin/orders", label: "Pedidos", icon: ShoppingBag },
];

const advisorDestinations: SidebarDestination[] = [
  { href: "/asesor", label: "Mi día", icon: House },
  { href: "/asesor/mensajes", label: "Mensajes", icon: MessagesSquare },
  { href: "/asesor/catalogo", label: "Catálogo", icon: BookOpenText },
  { href: "/asesor/abonos", label: "Abonos", icon: ClipboardCheck },
  { href: "/asesor/cotizaciones", label: "Cotizaciones", icon: FileText },
];

export function AdminSidebar({
  children,
  canAccessMessaging = false,
  mobileLabel = "Administración",
  variant = "admin",
}: {
  children: ReactNode;
  canAccessMessaging?: boolean;
  mobileLabel?: string;
  variant?: "admin" | "advisor";
}) {
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const open = openPath === pathname;
  const destinations = variant === "advisor" ? advisorDestinations : defaultDestinations;

  useEffect(() => {
    const media = window.matchMedia("(max-width: 920px)");
    const close = () => setOpenPath(null);
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !sidebarRef.current?.contains(event.target)) setOpenPath(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <>
    <aside
      ref={sidebarRef}
      className="admin-sidebar"
      data-mobile-open={open}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpenPath(null);
          buttonRef.current?.focus();
        }
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpenPath(null);
      }}
    >
      <div className="admin-mobile-header">
        <span>{pathname === "/admin/mensajes" || pathname === "/asesor/mensajes" ? "Mensajes" : mobileLabel}</span>
        <button
          ref={buttonRef}
          type="button"
          className="admin-mobile-menu-button"
          aria-expanded={open}
          aria-controls="admin-sidebar-navigation"
          onClick={() => setOpenPath(open ? null : pathname)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
          {open ? "Cerrar" : "Menú"}
        </button>
      </div>
      <div
        className="admin-sidebar-main"
        id="admin-sidebar-navigation"
        onClick={(event) => {
          if (open && (event.target as HTMLElement).closest("a[href]")) {
            setOpenPath(null);
            buttonRef.current?.focus();
          }
        }}
      >
        {children}
      </div>
    </aside>
    <nav className="admin-mobile-dock" aria-label="Accesos frecuentes">
      {destinations.filter(({ requiresMessagingAccess }) => !requiresMessagingAccess || canAccessMessaging).map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== "/admin" && href !== "/asesor" && pathname.startsWith(href + "/"));
        return <Link key={href} href={href === "/asesor" ? advisorMobileDayHref : href} aria-current={active ? "page" : undefined} onClick={() => setOpenPath(null)}><Icon size={20} aria-hidden="true" /><span>{label}</span></Link>;
      })}
    </nav>
    </>
  );
}
