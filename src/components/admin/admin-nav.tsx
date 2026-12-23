"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Bot, House, ChartNoAxesCombined,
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
    title: "Inicio",
    links: [
      { href: "/admin", label: "Inicio comercial", icon: House },
      { href: "/admin/mensajes", label: "Mensajes", icon: MessageCircle, unreadKey: "total", requiresMessagingAccess: true, exact: true },
      { href: "/admin?view=reportes", label: "Reportes y gráficos", icon: ChartNoAxesCombined },
      { href: "/", label: "Ver catálogo", icon: Store },
      { href: "/qr", label: "QR tienda", icon: QrCode },
    ],
  },
  {
    title: "Conversaciones",
    links: [
      ...messageChannelLinks("admin").map(channel => ({ ...channel, requiresMessagingAccess: true })),
      { href: "/admin/mensajes/correcciones", label: "Correcciones", icon: ListChecks, unreadKey: "corrections", requiresMessagingAccess: true },
      { href: "/admin/opiniones", label: "Opiniones", icon: MessageSquareHeart },
      { href: "/admin/reclamos", label: "Libro de reclamaciones", icon: ShieldAlert, badgeKey: "newComplaintsCount" },
    ],
  },
  {
    title: "Ventas y posventa",
    links: [
      { href: "/admin/orders", label: "Pedidos y pagos", icon: ShoppingBag, badgeKey: "pendingOrdersCount" },
      { href: "/admin/orders?status=REVIEW", label: "Abonos por verificar", icon: ClipboardCheck, unreadKey: "paymentReviews", requiresMessagingAccess: true },
      { href: "/admin/quotes", label: "Cotizaciones", icon: FileText, badgeKey: "pendingQuotesCount" },
      { href: "/admin/mensajes/astra/ventas", label: "Canal de ventas", icon: ChartNoAxesCombined, unreadKey: "paymentReviews", requiresMessagingAccess: true },
    ],
  },
  {
    title: "Catálogo",
    links: [
      { href: "/admin/products", label: "Productos", icon: PackageSearch, badgeKey: "lowStockProductsCount" },
      { href: "/admin/products/new", label: "Nuevo producto", icon: PackagePlus },
      { href: "/admin/atencion", label: "Requiere atención", icon: TriangleAlert, badgeKey: "productsNeedingPhotoCount" },
      { href: "/admin/categories", label: "Categorías", icon: FolderTree },
      { href: "/admin/fichas", label: "Fichas digitales / QR", icon: QrCode },
      { href: "/admin/collections", label: "Ofertas y preventa", icon: Tag },
      { href: "/admin/cupones", label: "Cupones de Descuento", icon: Tag },
      { href: "/admin/banners", label: "Banners y campañas", icon: ImagePlus },
    ],
  },
  {
    title: "Superbot",
    links: [
      { href: "/admin/mensajes/astra", label: "Entrenar Superbot", icon: Bot, requiresMessagingAccess: true, exact: true },
      { href: "/admin/mensajes/astra/calidad", label: "Monitor de calidad", icon: ListChecks, requiresMessagingAccess: true },
    ],
  },
  {
    title: "Reportes y sistema",
    links: [
      { href: "/admin/analitica", label: "Visitas y mapas de calor", icon: ChartNoAxesCombined },
      { href: "/admin/erp", label: "Sincronización ERP", icon: DatabaseZap },
      { href: "/admin/users", label: "Usuarios", icon: UsersRound },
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
  const params = useSearchParams();
  const current = pathname === "/admin" && (params.has("period") || params.get("view")==="reportes")
    ? "/admin?view=reportes" : pathname === "/admin/orders" && params.get("status")==="REVIEW"
    ? "/admin/orders?status=REVIEW" : pathname;
  const router = useRouter();
  const mobile = useAdminMobile();
  const unread = useUnreadCounts();
  const [search, setSearch] = useState("");
  const [mobileSection, setMobileSection] = useState<string | null>(null);
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const query = normalize(search.trim());
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSearch(""));
    return () => cancelAnimationFrame(frame);
  }, [current]);
  const visibleSections = sections
    .map((section) => ({
      ...section,
      links: section.links.filter((link) => !link.requiresMessagingAccess || canAccessMessaging),
    }))
    .filter((section) => section.links.length > 0);
  const activeHref = visibleSections.flatMap(s => s.links)
    .filter(l => l.href && (l.href === current || (!l.exact && l.href !== "/admin" && current.startsWith(l.href + "/"))))
    .sort((a,b) => (b.href?.length ?? 0) - (a.href?.length ?? 0))[0]?.href;
  const activeSection = visibleSections.find(s => s.links.some(l => l.href === activeHref))?.title;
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
    "Catálogo": false, "Superbot": false, "Reportes y sistema": false
  });
  
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const saved = localStorage.getItem("admin-nav-expanded");
      if (saved) {
        try {
          const preferences = JSON.parse(saved);
          setExpandedSections(prev => ({ ...prev, ...preferences }));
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
    const newState = { ...expandedSections, [title]: expandedSections[title] === false };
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
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={e=>{if(e.key==="Escape")setSearch("")}} placeholder="Buscar en el menú…" />
      </label>
      {visibleSections.map((section) => {
        const links = section.links.filter(link => !query || normalize(link.label + " " + section.title).includes(query));
        if (!links.length) return null;
        const isExpanded = Boolean(query) || (mobile ? (mobileSection ?? activeSection ?? "Inicio") === section.title : expandedSections[section.title] !== false);
        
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
                const isActive = isLink && link.href === activeHref;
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
                    onClick={() => { setTooltip(null); setSearch(""); }}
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
