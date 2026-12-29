"use client";

import { createPortal } from "react-dom";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Boxes,
  Download,
  Eye,
  EyeOff,
  ImageOff,
  Plus,
  PackageX,
  PencilLine,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  SquareCheckBig,
  TriangleAlert,
  Trash2,
  Warehouse,
} from "lucide-react";
import { deleteProductAction } from "@/app/admin/actions";
import type {
  AdminProductCatalogStats,
  AdminProductListItem,
  BrandOption,
  CategoryOption,
} from "@/lib/store";
import { formatCurrency } from "@/lib/utils";
import { getAdminViewportBounds } from "@/lib/admin-viewport";

type AdminProductsWorkspaceProps = {
  products: AdminProductListItem[];
  categories: CategoryOption[];
  brands: BrandOption[];
  status: string;
  page: number;
  pageSize: number;
  totalPages: number;
  totalResults: number;
  stats: AdminProductCatalogStats;
  filters: {
    q: string;
    category: string;
    brand: string;
    visibility: "all" | "visible" | "hidden";
    photo: "all" | "missing" | "with-photo";
    stock: "all" | "low" | "out";
    featured: "all" | "only";
    sync: "all" | "synced" | "unsynced" | "stale";
    issue: "all" | "review";
  };
};

type BulkAction = "hide" | "show" | "feature" | "unfeature" | "hide-without-photo";

type ToastState = {
  tone: "success" | "error" | "info";
  message: string;
} | null;

const statusMessages: Record<string, { tone: "success" | "error" | "info"; message: string }> = {
  created: { tone: "success", message: "Producto creado correctamente." },
  updated: { tone: "success", message: "Cambios guardados correctamente." },
  deleted: { tone: "success", message: "Producto eliminado correctamente." },
  "bulk-hidden": { tone: "success", message: "Los productos seleccionados fueron ocultados." },
  "bulk-deleted": { tone: "success", message: "Los productos seleccionados fueron eliminados." },
  "photo-hidden": { tone: "success", message: "Se ocultaron los productos sin foto." },
  "no-selection": { tone: "info", message: "Selecciona al menos un producto." },
  "invalid-action": { tone: "error", message: "La acción solicitada no es válida." },
};

function buildQuery(filters: AdminProductsWorkspaceProps["filters"], extra: Partial<Record<string, string>> = {}) {
  const params = new URLSearchParams();

  if (filters.q) {
    params.set("q", filters.q);
  }

  if (filters.category !== "all") {
    params.set("category", filters.category);
  }

  if (filters.brand !== "all") {
    params.set("brand", filters.brand);
  }

  if (filters.visibility !== "all") {
    params.set("visibility", filters.visibility);
  }

  if (filters.photo !== "all") {
    params.set("photo", filters.photo);
  }

  if (filters.stock !== "all") {
    params.set("stock", filters.stock);
  }

  if (filters.featured !== "all") {
    params.set("featured", filters.featured);
  }

  if (filters.sync !== "all") {
    params.set("sync", filters.sync);
  }

  if (filters.issue !== "all") {
    params.set("issue", filters.issue);
  }

  for (const [key, value] of Object.entries(extra)) {
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
  }

  return params.toString();
}

function formatDateTime(value: string | null) {
  if (!value) {
    return "Sin registro";
  }

  return new Intl.DateTimeFormat("es-PE", {
    hour12: true,
    timeZone: "America/Lima",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function CatalogHideDetails({ record }: { record: AdminProductListItem["catalogHide"] }) {
  if (!record) return null;
  return (
    <div className="admin-catalog-hide">
      <div>Ocultado por <strong>{record.name}</strong></div>
      {record.at ? (
        <time className="muted" dateTime={record.at}>{formatDateTime(record.at)}</time>
      ) : <small className="muted">Fecha no registrada</small>}
    </div>
  );
}

function formatRelativeFreshness(value: string | null) {
  if (!value) {
    return "Sin sincronización";
  }

  const diffMs = Date.now() - new Date(value).getTime();
  const diffHours = Math.round(diffMs / (1000 * 60 * 60));

  if (diffHours <= 0) {
    return "Hace menos de 1 hora";
  }

  if (diffHours < 24) {
    return `Hace ${diffHours} h`;
  }

  const diffDays = Math.round(diffHours / 24);
  return `Hace ${diffDays} d`;
}

async function postBulkAction(action: BulkAction, productIds: string[]) {
  const response = await fetch("/api/admin/products/bulk", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, productIds }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    updatedCount?: number;
    hiddenWithoutPhotoCount?: number;
    message?: string;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error ?? "No se pudo completar la acción.");
  }

  return payload;
}

export function AdminProductsWorkspace({
  products,
  categories,
  brands,
  status,
  page,
  totalPages,
  totalResults,
  pageSize,
  stats,
  filters,
}: AdminProductsWorkspaceProps) {
  const router = useRouter();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingAction, setPendingAction] = useState<BulkAction | null>(null);
  const [openMenuProductId, setOpenMenuProductId] = useState<string | null>(null);
  const [openMenuPosition, setOpenMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ productId: string; productName: string } | null>(null);
  const [previewProductId, setPreviewProductId] = useState<string | null>(null);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(
    filters.category !== "all" ||
      filters.brand !== "all" ||
      filters.photo !== "all" ||
      filters.stock === "low" ||
      filters.featured !== "all" ||
      filters.sync !== "all",
  );
  const menuButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const deleteFormRef = useRef<HTMLFormElement | null>(null);
  const [toast, setToast] = useState<ToastState>(status ? statusMessages[status] ?? {
    tone: "success",
    message: "Operación completada correctamente.",
  } : null);

  const selectedCount = selectedIds.length;
  const allSelected = products.length > 0 && selectedCount === products.length;
  const pageStart = totalResults > 0 ? (page - 1) * pageSize + 1 : 0;
  const pageEnd = Math.min(page * pageSize, totalResults);

  const hasAnyFilter =
    Boolean(filters.q) ||
    filters.category !== "all" ||
    filters.brand !== "all" ||
    filters.visibility !== "all" ||
    filters.photo !== "all" ||
    filters.stock !== "all" ||
    filters.featured !== "all" ||
    filters.sync !== "all" ||
    filters.issue !== "all";

  function toggleSelection(productId: string) {
    setSelectedIds((current) =>
      current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId],
    );
  }

  function setAllSelected(nextValue: boolean) {
    setSelectedIds(nextValue ? products.map((product) => product.id) : []);
  }

  function closeMenu() {
    setOpenMenuProductId(null);
    setOpenMenuPosition(null);
  }

  function closeDeleteTarget() {
    setDeleteTarget(null);
  }

  function openMenu(productId: string) {
    const button = menuButtonRefs.current[productId];

    if (!button) {
      return;
    }

    const rect = getAdminViewportBounds(button);
    const estimatedWidth = 18 * 16;
    const estimatedHeight = 220;
    const shouldOpenAbove = rect.bottom + estimatedHeight + 16 > rect.viewportHeight;
    const top = shouldOpenAbove ? Math.max(12, rect.top - estimatedHeight - 12) : rect.bottom + 12;
    const left = Math.min(
      Math.max(12, rect.right - estimatedWidth),
      rect.viewportWidth - estimatedWidth - 12,
    );

    setOpenMenuProductId(productId);
    setOpenMenuPosition({ top, left });
  }

  async function runBulkAction(action: BulkAction, productIds: string[]) {
    if (!productIds.length && action !== "hide-without-photo") {
      setToast({ tone: "error", message: "Selecciona al menos un producto." });
      return;
    }

    const confirmMessage = {
      hide: `Ocultar ${productIds.length} productos seleccionados?`,
      show: `Mostrar ${productIds.length} productos seleccionados?`,
      feature: `Marcar ${productIds.length} productos seleccionados como destacados?`,
      unfeature: `Quitar destacado a ${productIds.length} productos seleccionados?`,
      "hide-without-photo": "Ocultar todos los productos sin foto?",
    }[action];

    if (!window.confirm(confirmMessage)) {
      return;
    }

    setPendingAction(action);

    try {
      const payload = await postBulkAction(action, productIds);
      const totalUpdated =
        action === "hide-without-photo"
          ? payload.hiddenWithoutPhotoCount ?? payload.updatedCount ?? 0
          : payload.updatedCount ?? 0;

      setSelectedIds([]);
      setToast({
        tone: "success",
        message:
          action === "hide-without-photo"
            ? `${totalUpdated} productos sin foto fueron ocultados.`
            : `${totalUpdated} productos actualizados correctamente.`,
      });
      router.refresh();
      closeMenu();
    } catch (error) {
      setToast({
        tone: "error",
        message: error instanceof Error ? error.message : "No se pudo completar la acción.",
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function runSingleAction(action: Exclude<BulkAction, "hide-without-photo">, productId: string) {
    await runBulkAction(action, [productId]);
  }

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      const popover = document.querySelector(".admin-product-more-popover");
      if (popover && !popover.contains(target)) {
        closeMenu();
      }

      const deleteDialog = document.querySelector(".admin-confirm-dialog");
      if (deleteDialog && !deleteDialog.contains(target)) {
        closeDeleteTarget();
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeMenu();
      }
    }

    function handleViewportChange() {
      closeMenu();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, []);

  const activeProduct = openMenuProductId
    ? products.find((product) => product.id === openMenuProductId) ?? null
    : null;
  const previewProduct = previewProductId
    ? products.find((product) => product.id === previewProductId) ?? null
    : null;

  const selectedVisibleCount = selectedIds.filter((id) => {
    const product = products.find((item) => item.id === id);
    return product ? product.isVisible : false;
  }).length;
  const selectedHiddenCount = selectedCount - selectedVisibleCount;
  const selectedFeaturedCount = selectedIds.filter((id) => {
    const product = products.find((item) => item.id === id);
    return product ? product.isFeatured : false;
  }).length;
  const hasHardReview = stats.needsReviewProducts > 0;

  const quickFilters = [
    { label: "Todos", href: "/admin/products", tone: "neutral", count: stats.totalProducts, icon: Boxes, active: !hasAnyFilter },
    { label: "Publicados", href: `/admin/products?${buildQuery(filters, { visibility: "visible", stock: "", photo: "", issue: "" })}`, tone: "positive", count: stats.visibleProducts, icon: Eye, active: filters.visibility === "visible" && filters.issue === "all" },
    { label: "Ocultos", href: `/admin/products?${buildQuery(filters, { visibility: "hidden", stock: "", photo: "", issue: "" })}`, tone: "neutral", count: stats.hiddenProducts, icon: EyeOff, active: filters.visibility === "hidden" },
    { label: "Requieren atención", href: `/admin/products?${buildQuery(filters, { issue: "review", visibility: "", stock: "", photo: "" })}`, tone: hasHardReview ? "danger" : "muted", count: stats.needsReviewProducts, icon: TriangleAlert, active: filters.issue === "review" },
    { label: "Sin stock", href: `/admin/products?${buildQuery(filters, { stock: "out", issue: "" })}`, tone: stats.outOfStockProducts > 0 ? "warning" : "muted", count: stats.outOfStockProducts, icon: PackageX, active: filters.stock === "out" },
  ] as const;

  return (
    <section className="panel admin-products-panel">
      <div className="panel-header admin-products-page-head">
        <div>
          <p className="eyebrow">Productos</p>
          <h1><span className="admin-desktop-copy">Catálogo de productos</span><span className="admin-mobile-copy">Productos</span></h1>
          <p className="panel-copy">Busca, corrige y publica productos desde una sola vista.</p>
        </div>
        <div className="admin-products-head-actions">
          <form className="admin-products-export" action="/api/admin/products/export" method="get">
            <label className="sr-only" htmlFor="published-product-image-format">Formato de imágenes</label>
            <select id="published-product-image-format" name="format" defaultValue="jpg" aria-label="Formato de imágenes">
              <option value="jpg">Fotos JPG</option>
              <option value="png">Fotos PNG</option>
            </select>
            <button className="button button-secondary" type="submit">
              <Download size={16} />
              <span>Exportar publicados</span>
            </button>
          </form>
          <a className="button button-secondary" href="/api/admin/products/catalog-export" download>
            <Download size={16} />
            <span>Descargar catálogo</span>
          </a>
          <Link className="button button-primary admin-products-new-button" href="/admin/products/new" aria-label="Nuevo producto">
            <Plus size={17} />
            <span className="admin-desktop-copy">Nuevo producto</span><span className="admin-mobile-copy">Nuevo</span>
          </Link>
        </div>
      </div>

      {toast ? (
        <div className={`admin-toast admin-toast-${toast.tone}`}>
          <strong>{toast.tone === "success" ? "Listo" : toast.tone === "error" ? "Error" : "Aviso"}</strong>
          <span>{toast.message}</span>
          <button
            className="icon-button admin-toast-close"
            onClick={() => setToast(null)}
            type="button"
          >
            <SquareCheckBig size={16} />
          </button>
        </div>
      ) : null}

      <section className="admin-products-sanity-rail" aria-label="Vistas del catálogo">
        <label className="admin-mobile-catalog-view">
          <span className="sr-only">Vista del catálogo</span>
          <select
            value={quickFilters.find((filter) => filter.active)?.href ?? "custom"}
            onChange={(event) => router.push(event.target.value)}
          >
            {!quickFilters.some((filter) => filter.active) ? <option value="custom" disabled>Filtros personalizados</option> : null}
            {quickFilters.map((filter) => <option key={filter.label} value={filter.href}>{filter.label} · {filter.count}</option>)}
          </select>
        </label>
        <div className="admin-products-sanity-chips">
          {quickFilters.map((filter) => (
            <Link
              className={`admin-chip admin-chip-filter ${filter.active ? "is-active" : ""} is-${filter.tone}`}
              href={filter.href}
              key={filter.label}
            >
              <filter.icon size={14} />
              <span>{filter.label}</span>
              <strong>{filter.count}</strong>
            </Link>
          ))}
        </div>
      </section>

      <div className="admin-products-toolbar">
        <form className="filters-form admin-filters" method="GET">
          <label className="search-field">
            <Search size={18} />
            <input aria-label="Buscar productos por nombre, código o marca" defaultValue={filters.q} name="q" placeholder="Nombre, código o marca" />
          </label>
          <button className="button button-secondary admin-products-filter-toggle" onClick={() => setShowAdvancedFilters((value) => !value)} type="button" aria-label="Más filtros" aria-controls="product-advanced-filters" aria-expanded={showAdvancedFilters}>
            <SlidersHorizontal size={16} />
            <span className="admin-desktop-copy">Más filtros</span>
          </button>
          <input name="issue" type="hidden" value={filters.issue} />
          <button className="button button-primary admin-products-search-submit" type="submit" aria-label="Buscar">
            <Search className="admin-mobile-copy" size={18} /><span className="admin-desktop-copy">Buscar</span>
          </button>
          {hasAnyFilter ? (
            <Link className="button button-secondary" href="/admin/products">
              Limpiar
            </Link>
          ) : null}
          <div id="product-advanced-filters" className={`admin-products-advanced-filters ${showAdvancedFilters ? "is-open" : ""}`}>
            <select defaultValue={filters.category} name="category" aria-label="Categoría">
              <option value="all">Todas las categorías</option>
              {categories.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}
            </select>
            <select defaultValue={filters.brand} name="brand" aria-label="Marca">
              <option value="all">Todas las marcas</option>
              {brands.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
            <select defaultValue={filters.visibility} name="visibility" aria-label="Publicación">
              <option value="all">Toda publicación</option><option value="visible">Publicados</option><option value="hidden">Ocultos</option>
            </select>
            <select defaultValue={filters.photo} name="photo" aria-label="Imágenes">
              <option value="all">Todas las imágenes</option><option value="missing">Sin imagen</option><option value="with-photo">Con imagen</option>
            </select>
            <select defaultValue={filters.stock} name="stock" aria-label="Inventario">
              <option value="all">Todo el inventario</option><option value="low">Stock bajo</option><option value="out">Sin stock</option>
            </select>
            <select defaultValue={filters.featured} name="featured" aria-label="Promoción">
              <option value="all">Todos</option><option value="only">Solo destacados</option>
            </select>
            <select defaultValue={filters.sync} name="sync" aria-label="Sincronización ERP">
              <option value="all">Cualquier origen</option><option value="synced">Sincronizados</option><option value="unsynced">Manuales / sin sync</option><option value="stale">Sync desactualizada</option>
            </select>
          </div>
        </form>
      </div>

      {selectedCount > 0 ? (
        <div className="admin-products-selection-bar">
          <strong>{selectedCount} seleccionados</strong>
          <span className="muted">
            {selectedVisibleCount} visibles · {selectedHiddenCount} ocultos · {selectedFeaturedCount} destacados
          </span>
          <div className="actions-row admin-products-bulk-actions">
            <button
              className="button button-secondary"
              disabled={pendingAction !== null}
              onClick={() => void runBulkAction("hide", selectedIds)}
              type="button"
            >
              Ocultar
            </button>
            <button
              className="button button-secondary"
              disabled={pendingAction !== null}
              onClick={() => void runBulkAction("show", selectedIds)}
              type="button"
            >
              Mostrar
            </button>
            <button
              className="button button-secondary"
              disabled={pendingAction !== null}
              onClick={() => void runBulkAction("feature", selectedIds)}
              type="button"
            >
              Destacar
            </button>
            <button
              className="button button-secondary"
              disabled={pendingAction !== null}
              onClick={() => void runBulkAction("unfeature", selectedIds)}
              type="button"
            >
              Quitar destacado
            </button>
          </div>
        </div>
      ) : null}

      <p className="results-copy">
        Mostrando {pageStart}–{pageEnd} de {totalResults} · página {page} de {totalPages}.
      </p>

      {products.length ? (
        <div className="table-wrap">
          <table className="data-table admin-products-table">
            <thead>
              <tr>
                <th>
                  <label className="check admin-select-all">
                    <input
                      checked={allSelected}
                      onChange={(event) => setAllSelected(event.target.checked)}
                      type="checkbox"
                    />
                    <span />
                  </label>
                </th>
                <th>Producto</th>
                <th>Precios</th>
                <th>Inventario</th>
                <th>Publicación</th>
                <th>Alertas</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const hasPhoto = product.hasPhoto;
                const hasStock = product.stockUnits > 0;
                const isEffectivelyVisible = product.isVisible && hasPhoto;
                const needsReview = !hasPhoto || !hasStock;

                return (
                  <tr key={product.id}>
                    <td data-label="Sel.">
                      <label className="admin-product-select-target">
                      <span className="sr-only">Seleccionar {product.name}</span>
                      <input
                        checked={selectedIds.includes(product.id)}
                        form={undefined}
                        onChange={() => toggleSelection(product.id)}
                        type="checkbox"
                      />
                      </label>
                    </td>
                    <td data-label="Producto">
                      <div className="admin-product-identity">
                        {product.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            alt={product.name}
                            className="admin-product-thumb"
                            height={48}
                            decoding="async"
                            loading="lazy"
                            src={product.thumbnailUrl}
                            width={48}
                          />
                        ) : (
                          <span className="admin-product-thumb admin-product-thumb-empty">
                            <ImageOff size={16} />
                          </span>
                        )}
                        <div><strong>{product.name}</strong><p className="muted">{product.code} · {product.brand ?? "Sin marca"}</p></div>
                      </div>
                    </td>
                    <td data-label="Precios">
                      <strong>{formatCurrency(product.unitPrice)}</strong>
                      {product.wholesalePrice ? (
                        <p className="muted">Mayor: {formatCurrency(product.wholesalePrice)}</p>
                      ) : null}
                    </td>
                    <td data-label="Inventario"><strong>{product.stockUnits}</strong><p className="muted">unidades</p></td>
                    <td data-label="Publicación">
                      <span className={`status-badge ${isEffectivelyVisible ? "is-visible" : "is-hidden"}`}>
                        {isEffectivelyVisible ? "Publicado" : "Oculto"}
                      </span>
                      {product.isFeatured ? <span className="status-badge is-visible">Destacado</span> : null}
                      <CatalogHideDetails record={product.catalogHide} />
                    </td>
                    <td data-label="Alertas">
                      {needsReview ? (
                        <span className="status-badge is-warning">
                          {!hasPhoto && !hasStock ? "Sin foto y sin stock" : !hasPhoto ? "Sin foto" : "Sin stock"}
                        </span>
                      ) : <span className="muted">Sin alertas</span>}
                    </td>
                    <td data-label="Acciones">
                      <div className="table-actions admin-product-actions">
                        <Link className="icon-button" aria-label={`Editar ${product.name}`} href={`/admin/products/${product.id}`}>
                          <PencilLine size={16} />
                        </Link>
                        <button
                          className="icon-button"
                          aria-label={`Vista rápida de ${product.name}`}
                          onClick={() => setPreviewProductId(product.id)}
                          type="button"
                        >
                          <Eye size={16} />
                        </button>
                        {!hasPhoto ? (
                          <Link className="button button-secondary button-chip" href={`/admin/products/${product.id}#media`}>
                            Agregar foto
                          </Link>
                        ) : null}
                        <button
                          ref={(node) => {
                            menuButtonRefs.current[product.id] = node;
                          }}
                          className="icon-button"
                          aria-label={`Más acciones para ${product.name}`}
                          aria-haspopup="menu"
                          aria-expanded={openMenuProductId === product.id}
                          onClick={() => {
                            if (openMenuProductId === product.id) {
                              closeMenu();
                              return;
                            }

                            openMenu(product.id);
                          }}
                          type="button"
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        ) : (
          <article className="panel panel-slim empty-state admin-products-empty-state">
            <div className="admin-products-empty-icon">
              <Warehouse size={22} />
            </div>
            <div className="admin-products-empty-copy">
              <p className="eyebrow">Sin coincidencias</p>
              <h2>No hay productos con ese filtro</h2>
              <p className="panel-copy">
                Ajusta los filtros o crea un producto nuevo para seguir operando sin romper el ritmo del catálogo.
              </p>
            </div>
            <div className="admin-products-empty-actions">
              <Link className="button button-primary" href="/admin/products/new">
                <PencilLine size={16} />
                Crear producto
              </Link>
              <Link className="button button-secondary" href="/admin/products">
                <ArrowRight size={16} />
                Limpiar filtros
              </Link>
            </div>
          </article>
        )}

      <div className="pagination-row">
        {page > 1 ? (
          <Link className="button button-secondary" href={`/admin/products?${buildQuery(filters, { page: String(page - 1) })}`}>
            Página anterior
          </Link>
        ) : (
          <span />
        )}

        {page < totalPages ? (
          <Link className="button button-secondary" href={`/admin/products?${buildQuery(filters, { page: String(page + 1) })}`}>
            Siguiente página
          </Link>
        ) : null}
      </div>

      {openMenuProductId && openMenuPosition && activeProduct && typeof document !== "undefined"
        ? createPortal(
            <div
              className="admin-product-more-popover"
              style={{
                left: `${openMenuPosition.left}px`,
                top: `${openMenuPosition.top}px`,
              }}
            >
              <div className="admin-product-more-menu">
                {!activeProduct.hasPhoto ? (
                  <button
                    className="button button-secondary button-chip"
                    disabled={pendingAction !== null}
                    onClick={() => void runSingleAction("hide", activeProduct.id)}
                    type="button"
                  >
                    Ocultar
                  </button>
                ) : null}
                <button
                  className="button button-secondary button-chip"
                  disabled={pendingAction !== null}
                  onClick={() => {
                    void runSingleAction(activeProduct.isVisible ? "hide" : "show", activeProduct.id);
                  }}
                  type="button"
                >
                  {activeProduct.isVisible ? "Ocultar" : "Mostrar"}
                </button>
                <button
                  className="button button-secondary button-chip"
                  disabled={pendingAction !== null}
                  onClick={() => void runSingleAction(activeProduct.isFeatured ? "unfeature" : "feature", activeProduct.id)}
                  type="button"
                >
                  {activeProduct.isFeatured ? "Quitar destacado" : "Destacar"}
                </button>
                <button
                  className="button button-secondary button-chip danger"
                  disabled={pendingAction !== null}
                  onClick={() => {
                    closeMenu();
                    setDeleteTarget({ productId: activeProduct.id, productName: activeProduct.name });
                  }}
                  type="button"
                >
                  <Trash2 size={16} />
                  Eliminar
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}

      {previewProduct && typeof document !== "undefined"
        ? createPortal(
            <div className="admin-preview-backdrop" role="presentation" onClick={() => setPreviewProductId(null)}>
              <aside
                aria-label={`Vista rápida de ${previewProduct.name}`}
                className="admin-preview-drawer"
                role="dialog"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="admin-preview-head">
                  <div>
                    <p className="eyebrow">Vista rápida</p>
                    <h2>{previewProduct.name}</h2>
                    <p className="muted">{previewProduct.code} · {previewProduct.brand ?? "Sin marca"}</p>
                  </div>
                  <button className="icon-button" onClick={() => setPreviewProductId(null)} type="button">
                    <SquareCheckBig size={16} />
                  </button>
                </div>

                <div className="admin-preview-media">
                  {previewProduct.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt={previewProduct.name}
                      className="admin-preview-image"
                      src={previewProduct.thumbnailUrl}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="admin-preview-empty-media">
                      <ImageOff size={26} />
                      <span>Sin imagen principal</span>
                    </div>
                  )}
                </div>

                <div className="admin-preview-metrics">
                  <article>
                    <span>Precio</span>
                    <strong>{formatCurrency(previewProduct.unitPrice)}</strong>
                  </article>
                  <article>
                    <span>Stock</span>
                    <strong>{previewProduct.stockUnits}</strong>
                  </article>
                  <article>
                    <span>Sync</span>
                    <strong>{formatRelativeFreshness(previewProduct.lastSyncedAt)}</strong>
                  </article>
                  <article>
                    <span>Estado</span>
                    <strong>{previewProduct.isVisible && previewProduct.hasPhoto ? "Visible" : "Oculto"}</strong>
                  </article>
                </div>

                <div className="admin-preview-badges">
                  <span className={`status-badge ${previewProduct.isVisible && previewProduct.hasPhoto ? "is-visible" : "is-hidden"}`}>
                    {previewProduct.isVisible && previewProduct.hasPhoto ? "Publicado" : "Oculto"}
                  </span>
                  <span className={`status-badge ${previewProduct.hasPhoto ? "is-visible" : "is-warning"}`}>
                    {previewProduct.hasPhoto ? "Con foto" : "Sin foto"}
                  </span>
                  {previewProduct.isFeatured ? <span className="status-badge is-visible">Destacado</span> : null}
                  {previewProduct.stockUnits <= 12 ? (
                    <span className="status-badge is-warning">{previewProduct.stockUnits <= 0 ? "Sin stock" : "Stock bajo"}</span>
                  ) : null}
                </div>

                <div className="admin-preview-copy">
                  <CatalogHideDetails record={previewProduct.catalogHide} />
                  <div>
                    <span>Descripción</span>
                    <p>{previewProduct.name}</p>
                  </div>
                  <div>
                    <span>Última sincronización</span>
                    <p>{previewProduct.lastSyncedAt ? formatDateTime(previewProduct.lastSyncedAt) : "Sin sync reciente"}</p>
                  </div>
                </div>

                <div className="admin-preview-actions">
                  <Link className="button button-primary" href={`/admin/products/${previewProduct.id}`}>
                    <PencilLine size={16} />
                    Editar producto
                  </Link>
                  <Link className="button button-secondary" href={`/admin/products/${previewProduct.id}#media`}>
                    <ArrowRight size={16} />
                    Ir a media
                  </Link>
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}

      {deleteTarget
        ? createPortal(
            <div className="admin-confirm-backdrop" role="presentation" onClick={closeDeleteTarget}>
              <div
                aria-modal="true"
                className="admin-confirm-dialog"
                role="dialog"
                onClick={(event) => event.stopPropagation()}
              >
                <p className="eyebrow">Confirmación</p>
                <h2>Eliminar producto</h2>
                <p>Eliminarás {deleteTarget.productName}. Esta acción no se puede deshacer.</p>
                <form action={deleteProductAction} ref={deleteFormRef}>
                  <input name="productId" type="hidden" value={deleteTarget.productId} />
                  <div className="admin-confirm-actions">
                    <button className="button button-secondary" onClick={closeDeleteTarget} type="button">
                      Cancelar
                    </button>
                    <button
                      className="button button-primary"
                      disabled={pendingAction !== null}
                      onClick={() => {
                        setPendingAction("hide");
                        deleteFormRef.current?.requestSubmit();
                      }}
                      type="button"
                    >
                      Eliminar
                    </button>
                  </div>
                </form>
              </div>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
