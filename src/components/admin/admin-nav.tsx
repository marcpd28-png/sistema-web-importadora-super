"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  ChartNoAxesCombined,
  DatabaseZap,
  FileText,
  FolderTree,
  ImagePlus,
  ListChecks,
  MessageCircle,
  MessageSquareHeart,
  PackagePlus,
  PackageSearch,
  QrCode,
  Settings,
  ShieldAlert,
  TriangleAlert,
  ShoppingBag,
  ClipboardCheck,
  Store,
  Tag,
  UsersRound,
  ChevronDown,
  ChevronRight
} from "lucide-react";
import { logoutAction } from "@/app/admin/actions";
import type { AdminNavBadges } from "@/lib/admin";
import { cn } from "@/lib/utils";
import { getAdminViewportBounds } from "@/lib/admin-viewport";
import { useAdminMobile } from "./use-admin-mobile";
import { useUnreadCounts } from "./messages/use-unread-counts";
import { messageChannelLinks } from "./messages/channel-navigation";

type AdminNavLink = {
  href?: string;
  label: string;
  icon: typeof ChartNoAxesCombined;
  kind?: "link" | "action";
  badgeKey?: keyof AdminNavBadges;
  unreadKey?: keyof ReturnType<typeof useUnreadCounts>;
  requiresMessagingAccess?: boolean;
  exact?: boolean;
};

type AdminNavSection = {
  title: string;
  links: AdminNavLink[];
};

const sections: AdminNavSection[] = [
  {
    title: "Principal",
    links: [
      { href: "/admin", label: "Dashboard", icon: ChartNoAxesCombined },
      { href: "/", label: "Ver catálogo", icon: Store },
      { href: "/qr", label: "QR tienda", icon: QrCode },
    ],
  },
  {
    title: "Catálogo e Inventario",
    links: [
      { href: "/admin/products", label: "Productos", icon: PackageSearch, badgeKey: "lowStockProductsCount" },
      { href: "/admin/atencion", label: "Requiere atención", icon: TriangleAlert, badgeKey: "productsNeedingPhotoCount" },
      { href: "/admin/products/new", label: "Nuevo producto", icon: PackagePlus },
      { href: "/admin/categories", label: "Categorías", icon: FolderTree },
      { href: "/admin/fichas", label: "Fichas digitales / QR", icon: QrCode },
    ],
  },
  {
    title: "Ventas y Marketing",
    links: [
      { href: "/admin/analitica", label: "Visitas y mapas de calor", icon: ChartNoAxesCombined },
      { href: "/admin/orders", label: "Órdenes / Pagos", icon: ShoppingBag, badgeKey: "pendingOrdersCount" },
      { href: "/admin/mensajes/astra/ventas", label: "Canal de ventas", icon: ChartNoAxesCombined, unreadKey: "paymentReviews", requiresMessagingAccess: true },
      { href: "/admin/orders?status=REVIEW", label: "Abonos por verificar", icon: ClipboardCheck, unreadKey: "paymentReviews", requiresMessagingAccess: true },
      { href: "/admin/quotes", label: "Cotizaciones", icon: FileText, badgeKey: "pendingQuotesCount" },
      { href: "/admin/cupones", label: "Cupones de Descuento", icon: Tag },
      { href: "/admin/banners", label: "Banners y campañas", icon: ImagePlus },
      { href: "/admin/collections", label: "Ofertas y preventa", icon: Tag },
    ],
  },
  {
    title: "Clientes y Atención",
    links: [
      { href: "/admin/users", label: "Usuarios", icon: UsersRound },
      ...messageChannelLinks("admin").map(channel => ({ ...channel, requiresMessagingAccess: true })),
      { href: "/admin/mensajes", label: "Centro Mensajes", icon: MessageCircle, unreadKey: "total", requiresMessagingAccess: true, exact: true },
      { href: "/admin/mensajes/correcciones", label: "Correcciones", icon: ListChecks, unreadKey: "corrections", requiresMessagingAccess: true },
      { href: "/admin/opiniones", label: "Opiniones", icon: MessageSquareHeart },
      { href: "/admin/reclamos", label: "Libro Reclam.", icon: ShieldAlert, badgeKey: "newComplaintsCount" },
    ],
  },
  {
    title: "Integraciones y Sistema",
    links: [
      { href: "/admin/erp", label: "Sincronización ERP", icon: DatabaseZap },
      { href: "/admin/settings", label: "Configuración general", icon: Settings },
    ],
  },
];

type AdminNavProps = {
  badges?: AdminNavBadges;
  canAccessMessaging?: boolean;
};

export function AdminNav({ badges, canAccessMessaging = false }: AdminNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const mobile = useAdminMobile();
  const unread = useUnreadCounts();
  const [search, setSearch] = useState("");
  const [mobileSection, setMobileSection] = useState<string | null>(null);
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const query = mobile ? normalize(search.trim()) : "";
  const visibleSections = sections
    .map((section) => ({
      ...section,
      links: section.links.filter((link) => !link.requiresMessagingAccess || canAccessMessaging),
    }))
    .filter((section) => section.links.length > 0);
  const activeSection = visibleSections.find(section => section.links.some(link => link.href === pathname || (link.href !== "/admin" && link.href !== "/" && link.href && pathname.startsWith(link.href + "/"))))?.title;
  const [tooltip, setTooltip] = useState<{ label: string; left: number; top: number } | null>(null);
  const showTooltip = (element: HTMLElement, label: string) => {
    if (window.matchMedia("(max-width: 920px)").matches || !document.body.classList.contains("admin-sidebar-collapsed")) return;
    const rect = getAdminViewportBounds(element);
    setTooltip({ label, left: Math.min(rect.right + 10, rect.viewportWidth - 250), top: Math.max(8, Math.min(rect.top, rect.viewportHeight - 60)) });
  };
  useEffect(() => {
    const hide = () => setTooltip(null);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    "Principal": true,
    "Catálogo e Inventario": true,
    "Ventas y Marketing": true,
    "Clientes y Atención": true,
    "Integraciones y Sistema": true
  });
  
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const saved = localStorage.getItem("admin-nav-expanded");
      if (saved) {
        try {
          setExpandedSections(JSON.parse(saved));
        } catch {
          localStorage.removeItem("admin-nav-expanded");
        }
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, []);

  const toggleSection = (title: string) => {
    if (mobile) {
      setMobileSection((mobileSection ?? activeSection) === title ? "" : title);
      return;
    }
    const newState = { ...expandedSections, [title]: !expandedSections[title] };
    setExpandedSections(newState);
    localStorage.setItem("admin-nav-expanded", JSON.stringify(newState));
  };

  const handlePrefetch = (href?: string) => {
    if (href) {
      router.prefetch(href);
    }
  };

  return (
    <nav className="admin-nav" aria-label="Navegación administrativa">
      <label className="admin-mobile-nav-search">
        <span className="sr-only">Buscar una sección</span>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar una sección…" />
      </label>
      {visibleSections.map((section) => {
        const links = section.links.filter(link => !query || normalize(link.label + " " + section.title).includes(query));
        if (!links.length) return null;
        const isExpanded = mobile ? Boolean(query) || (mobileSection ?? activeSection) === section.title : expandedSections[section.title] !== false;
        
        return (
          <section className="admin-nav-section" key={section.title}>
            <button 
              type="button"
              className="admin-nav-section-title"
              aria-expanded={isExpanded}
              aria-controls={`admin-nav-${section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              onClick={() => toggleSection(section.title)}
              title={isExpanded ? "Colapsar sección" : "Expandir sección"}
            >
              <span>{section.title}</span>
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            <div
              className={cn("admin-nav-links", !isExpanded && "is-accordion-closed")}
              id={`admin-nav-${section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
            >
              {links.map((link) => {
                const Icon = link.icon;
                const isLink = link.kind !== "action" && Boolean(link.href);
                const isActive =
                  isLink &&
                  (pathname === link.href ||
                    (!link.exact && link.href !== "/admin" && link.href !== "/" && pathname.startsWith(`${link.href}/`)));
                const badgeCount = link.unreadKey ? unread[link.unreadKey] : link.badgeKey && badges ? badges[link.badgeKey] : 0;

                if (link.kind === "action") {
                  return (
                    <form action={logoutAction} key={link.label}>
                      <button className="admin-nav-link admin-nav-button" type="submit" aria-label={link.label}
                        onMouseEnter={event => showTooltip(event.currentTarget, link.label)} onMouseLeave={() => setTooltip(null)}
                        onFocus={event => showTooltip(event.currentTarget, link.label)} onBlur={() => setTooltip(null)} onClick={() => setTooltip(null)}>
                        <span className="admin-nav-icon">
                          <Icon size={18} />
                        </span>
                        <span className="admin-nav-label">{link.label}</span>
                      </button>
                    </form>
                  );
                }

                if (!link.href) {
                  return null;
                }

                return (
                  <Link
                    key={link.href}
                    className={cn(
                      "admin-nav-link",
                      isActive && "is-active",
                    )}
                    href={link.href}
                    aria-current={isActive ? "page" : undefined}
                    aria-label={link.unreadKey && badgeCount ? `${link.label}, ${badgeCount} ${link.unreadKey === "corrections" || link.unreadKey === "paymentReviews" ? "por revisar" : "sin leer"}` : link.label}
                    onFocus={event => { handlePrefetch(link.href); showTooltip(event.currentTarget, link.label); }}
                    onMouseEnter={event => { handlePrefetch(link.href); showTooltip(event.currentTarget, link.label); }}
                    onMouseLeave={() => setTooltip(null)}
                    onBlur={() => setTooltip(null)}
                    onClick={() => setTooltip(null)}
                    onTouchStart={() => handlePrefetch(link.href)}
                  >
                    <span className="admin-nav-icon">
                      <Icon size={18} />
                    </span>
                    <span className="admin-nav-label">{link.label}</span>
                    {badgeCount > 0 ? (
                      <span className="admin-nav-badge">{badgeCount}</span>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
      {query && !visibleSections.some(section => section.links.some(link => normalize(link.label + " " + section.title).includes(query))) ? <p className="muted">No hay secciones con ese nombre.</p> : null}
      {tooltip ? createPortal(<div className="admin-nav-tooltip" role="tooltip" style={{ left: tooltip.left, top: tooltip.top }}>{tooltip.label}</div>, document.body) : null}
    </nav>
  );
}
