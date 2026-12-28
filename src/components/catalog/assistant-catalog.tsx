"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, MessageCircle, Minus, Package, Plus, Search, ShoppingBag, ShoppingCart, X } from "lucide-react";
import { currentCartProducts } from "./current-cart-products";
import { ProductPhoto } from "./product-photo";
import { galleryRequest, catalogKey, catalogLine, catalogScope, photoCategoryKeys, type WebProduct } from "@/lib/web-catalog";
import { catalogQuery, matchesFilter, parseGalleryScope, webPreviewSize } from "@/lib/astra-catalog-search";
import { matchesGalleryScope } from "@/lib/web-gallery-scope";
import { isCartStoreHydrated, rehydrateCartStore, useCartStore } from "./cart-store";
import styles from "./assistant-catalog.module.css";

const pageSize = 24;
const format = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Photo({ product, eager }: { product: WebProduct; eager: boolean }) {
  const [broken, setBroken] = useState(false);
  return product.image && !broken
    ? <Image fill unoptimized src={product.image} alt="" loading={eager ? "eager" : "lazy"} onError={() => setBroken(true)} />
    : <Package size={32} aria-hidden="true" />;
}

export function AssistantCatalog({ open, close, finish, symbol, newReply, initialFilter, initialCodes, consult, chatBusy, resumeChat }: {
  resumeChat?: boolean;
  consult?: (message: string) => void;
  chatBusy?: boolean;
  initialCodes?: string[];
  initialFilter?: string;
  open: boolean; close: () => void; finish: () => void; symbol: string; newReply: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [products, setProducts] = useState<WebProduct[]>([]);
  const [request, setRequest] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [category, setCategory] = useState("");
  const [shared, setShared] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const initialized = useRef(false);
  const [limit, setLimit] = useState(pageSize);
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  // Ordered references never enter the purchase quantities or the cart.
  const [references, setReferences] = useState<string[]>([]);
  const asking = Boolean(consult);
  function toggleReference(code: string) {
    setReferences(previous => {
      if (previous.includes(code)) return previous.filter(item => item !== code);
      const next = [...previous, code];
      return galleryRequest(next) ? next : previous;
    });
  }
  const [review, setReview] = useState(false);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const cart = useCartStore(state => state.items);
  const requested = useMemo(()=>parseGalleryScope(initialFilter),[initialFilter]);
  const { groups, products: scopedProducts } = useMemo(() =>
    catalogScope(requested ? products.filter(p=>matchesGalleryScope(p,requested)) : products, shared), [products, shared, requested]);
  const isShared = shared.length > 0;
  const selected = products.filter(p => amounts[p.id] > 0);
  const money = (n: number) => symbol + " " + format.format(n);
  const terms = query.trim().split(/\s+/).map(catalogKey).filter(Boolean);
  const matches = (value: string) => terms.every(term => catalogKey(value).includes(term));
  const categoryList = groups.filter(g => matches(g.name));
  const filter = useMemo(() => catalogQuery(query), [query]);
  const hits = useMemo(() => {
    const pool = category ? groups.find(g => g.name === category)?.items || [] : scopedProducts;
    if (filter) return pool.filter(p => (!filter.max || p.price <= filter.max) &&
      (filter.codes ? filter.codes.includes(p.code.toUpperCase()) : matchesFilter(p, filter.filter)));
    if (!query.trim()) return pool;
    const tokens = query.trim().split(/\s+/).map(catalogKey).filter(Boolean);
    return pool.filter(p => {
      const key = catalogKey(p.name + " " + p.code + " " + p.category);
      return tokens.every(term => key.includes(term));
    });
  }, [category, groups, scopedProducts, filter, query]);
  const visible = review ? selected : hits;
  const showCategories = !requested && !category && !review && !filter;
  const showProducts = !!requested || review || category || terms.length > 0 || isShared;
  const lines = selected.map(p => catalogLine(p, cart, amounts[p.id]));
  const count = lines.reduce((sum, l) => sum + l.quantity, 0);
  const total = lines.reduce((sum, l) => sum + l.subtotal, 0);

  // Derive the opening state before painting, without clearing purchase quantities.
  const view = open ? JSON.stringify([asking, initialFilter]) : "";
  const [lastView, setLastView] = useState("");
  if (lastView !== view) {
    setLastView(view);
    if (open) {
      setReferences([]);
      setNotice("");
      setReview(false);
      const scope = initialFilter && catalogQuery(initialFilter);
      if (requested) {
        setCategory(""); setShared([]); setQuery(""); setLimit(pageSize);
      } else if (scope && scope.filter) {
        setCategory(""); setShared([]); setQuery(scope.label); setLimit(pageSize);
      } else if (asking && !initialCodes?.length) {
        setCategory(""); setShared([]); setQuery(""); setLimit(pageSize);
      }
    }
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    if (open) el.showModal();
    return () => el.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch("/api/shop-assistant/catalog", { signal: controller.signal, cache: request ? "reload" : "default" })
      .then(async response => {
        if (!response.ok) throw new Error("catalog");
        const data: { products: WebProduct[] } = await response.json();
        if (controller.signal.aborted) return;
        if (initialFilter || (asking && !initialCodes?.length)) {
          initialized.current = true;
        } else if (initialCodes?.length) {
          initialized.current = true;
          const keys = photoCategoryKeys(data.products, initialCodes);
          const scope = catalogScope(data.products, keys);
          setCategory(keys.length === 1 ? scope.groups[0]?.name ?? "" : "");
          setShared(keys.length > 1 ? keys : []);
          setQuery(""); setReview(false); setLimit(pageSize);
        } else if (!initialized.current && window.location.pathname.replace(/\/$/, "") === "/catalogo") {
          initialized.current = true;
          const params = new URLSearchParams(window.location.search);
          setShared((params.get("categorias") ?? "").split(",").filter(key => /^[a-z0-9]{1,100}$/.test(key)));
          const search = catalogQuery(params.get("buscar") ?? "");
          if (search) setQuery(search.label);
        }
        setProducts(data.products);
        setAmounts(previous => {
          const next: Record<string, number> = {};
          for (const p of data.products) {
            if (previous[p.id]) next[p.id] = catalogLine(p, useCartStore.getState().items, previous[p.id]).quantity;
          }
          return next;
        });
        setLoadError(!data.products.length);
      }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [open, request, initialCodes, initialFilter, asking]);

  useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0; }, [category, review, query, open]);

  function exit() {
    if (saving) return;
    setQuery(""); setCategory(""); setReview(false); setLimit(pageSize);
    if (asking) setShared([]);
    close();
  }

  function back() {
    if (saving) return;
    if (review) { setReview(false); return; }
    if (!category && !query && shared.length) { setShared([]); setLimit(pageSize); return; }
    if (!category && !query) return exit();
    setCategory(""); setQuery(""); setLimit(pageSize);
  }

  function adjust(p: WebProduct, quantity: number) {
    if (saving) return;
    const line = catalogLine(p, cart, quantity);
    setAmounts(old => ({ ...old, [p.id]: line.quantity }));
    if (review && !line.quantity && selected.length === 1) setReview(false);
    setNotice("");
  }

  async function confirm() {
    if (asking || saving || !selected.length) return;
    setSaving(true);
    setNotice("");
    try {
      if (!isCartStoreHydrated()) await rehydrateCartStore();
      const freshProducts = await currentCartProducts(selected.map(p => p.code));
      const live = new Map(freshProducts.products.map(p => [p.code, p]));
      const current = useCartStore.getState();
      const next = { ...amounts };
      const updated = products.map(p => {
        if (!amounts[p.id]) return p;
        const item = live.get(p.code);
        const fresh = item && item.id === p.id && item.hasPhoto && item.isVisible ? {
          ...p, stock: item.stockUnits, price: item.unitPrice, wholesale: item.wholesalePrice, min: item.wholesaleMinQty,
        } : { ...p, stock: 0 };
        next[p.id] = catalogLine(fresh, current.items, amounts[p.id]).quantity;
        return fresh;
      });
      if (updated.some((p, i) => amounts[p.id] && (next[p.id] !== amounts[p.id] || products[i].price !== p.price ||
          products[i].wholesale !== p.wholesale || products[i].min !== p.min))) {
        setAmounts(next);
        setProducts(updated);
        if (!Object.values(next).some(Boolean)) setReview(false);
        setNotice("Cambiaron los precios o el stock. Revisa la selección actualizada antes de agregarla.");
        return;
      }
      for (const p of selected) current.addItem(live.get(p.code)!, "unit", next[p.id]);
      setAmounts({});
      setCategory(""); setQuery(""); setReview(false); setLimit(pageSize);
      finish();
    } catch {
      setNotice("No se pudo confirmar el stock. Tu selección sigue aquí, vuelve a intentarlo.");
    } finally { setSaving(false); }
  }

  const title = review ? "Tu selección" : requested ? [requested.topic,requested.brand].filter(Boolean).join(" ") :
    asking ? (category || "Consultar productos") : category || (isShared ? (initialCodes?.length ? "Categorías de los productos" : "Catálogo compartido") : "Catálogo");
  const totalLabel = (n: number) => n === 1 ? "1 producto" : n + " productos";
  return (
    <dialog ref={dialog} className={styles.catalog} aria-label="Catálogo de la tienda"
      onCancel={event => { event.preventDefault(); back(); }}
      onClick={event => { if (event.target === event.currentTarget) exit(); }}>
      {open && <div className={styles.frame}>
        <header className={styles.header}>
          <button type="button" onClick={back} disabled={saving} aria-label="Volver"><ArrowLeft /></button>
          <div><h2>{title}</h2><small role="status">{review ? "Confirma las cantidades" :
            category || terms.length ? totalLabel(hits.length) :
              (groups.length === 1 ? "1 categoría" : groups.length + " categorías") + " · " + totalLabel(scopedProducts.length)}</small></div>
          <button type="button" onClick={exit} aria-label="Cerrar catálogo" disabled={saving}><X /></button>
        </header>
        {resumeChat && !newReply && <button className={styles.alert} type="button" onClick={exit}>
          <MessageCircle size={17}/> Volver a mi conversación <ChevronRight size={16}/>
        </button>}
        {newReply && <button className={styles.alert} type="button" onClick={exit}>
          <MessageCircle size={17} /> Ver respuesta del asesor <ChevronRight size={16} />
        </button>}
        {!review && <div className={styles.search}>
          <Search size={20} />
          <input type="search" aria-label="Buscar en el catálogo" value={query} placeholder={category ? "Nombre o código" : "Categoría, producto o código"}
            onChange={e => { setQuery(e.target.value); setLimit(pageSize); }} />
        </div>}
        {asking && <p role="note" style={{margin:0,padding:"8px 16px",fontSize:14,background:"#dcf6eb",color:"#064e42"}}>
          Elige hasta {webPreviewSize} modelos para preguntar en el chat. Tu carrito no cambia.
        </p>}
        {notice && <p role="alert" className={styles.notice}>{notice}</p>}
        {!review && isShared && <button className={styles.more} type="button"
          onClick={() => { setShared([]); setCategory(""); setQuery(""); setLimit(pageSize); }}>Ver todas las categorías</button>}
        <div ref={body} className={styles.body}>
          {loadError ? <div className={styles.empty}>No hay productos disponibles ahora.
            <button type="button" onClick={() => { setLoadError(false); setRequest(v => v + 1); }}>Volver a cargar</button></div>
            : !products.length ? <p className={styles.empty} role="status">Cargando catálogo…</p> : <>
            {showCategories && categoryList.length > 0 && <>
              <h3>{terms.length ? "Categorías" : "Elige una categoría"}</h3>
              <div className={styles.grid}>
                {categoryList.map(({ name, items }, index) => {
                  const qty = asking ? items.filter(p => references.includes(p.code)).length : items.reduce((sum, p) => sum + (amounts[p.id] || 0), 0);
                  return <button key={name} className={styles.category} type="button"
                    onClick={() => { setCategory(name); setQuery(""); setLimit(pageSize); }}>
                    <span className={styles.cover}><Photo product={items[0]} eager={index < 3} /></span>
                    {qty > 0 && <span className={styles.badge}><Check size={13} /> {qty}</span>}
                    <strong>{name}</strong>
                    <span className={styles.caption}>{items.length} {items.length === 1 ? "producto" : "productos"} <ChevronRight size={16} /></span>
                  </button>;
                })}
              </div>
            </>}
            {showProducts && <>
              {showCategories && hits.length > 0 && <h3>Productos encontrados ({hits.length})</h3>}
              {review && <button className={styles.more} type="button" onClick={() => { setReview(false); setCategory(""); setQuery(""); }}>
                <Plus size={18} /> Elegir más productos
              </button>}
              {!visible.length && <p className={styles.empty}>{isShared && !scopedProducts.length
                ? "Las categorías compartidas ya no tienen productos disponibles. Puedes ver todas las categorías."
                : "No encontramos productos. Prueba con otro nombre o código."}</p>}
              {(review ? visible : visible.slice(0, limit)).map(p => {
                const line = catalogLine(p, cart, asking ? 0 : amounts[p.id] || 0);
                const ordinal = references.indexOf(p.code) + 1;
                return <article className={styles.item} key={p.id} data-selected={asking ? ordinal > 0 : line.quantity > 0}>
                  <ProductPhoto variant="thumb" src={p.image} title={p.name} code={p.code} />
                  <div className={styles.info}>
                    <small>{p.code}{line.units > 0 && " · " + line.units + " en el carrito"}</small>
                    <h4>{p.name}</h4>
                    <b>{money(line.price)} <small>c/u</small></b>
                    {p.wholesale !== null && p.wholesale < p.price && <span className={styles.tier}>{line.wholesale ? "✓ Precio mayorista" : "Desde " + p.min + " a " + money(p.wholesale) + " c/u"}</span>}
                    {asking ? <button type="button" className={styles.choose}
                      aria-pressed={ordinal > 0} aria-label={(ordinal ? "Quitar de la consulta " : "Consultar ") + p.code}
                      disabled={!ordinal && (!p.image || p.stock <= 0 || !galleryRequest([...references, p.code]))}
                      style={ordinal ? {background:"#006453",color:"white"} : undefined}
                      onClick={() => toggleReference(p.code)}>
                      {ordinal ? <><Check size={17}/> Elegido · {ordinal}</> :
                        !p.image || p.stock <= 0 ? "Sin ficha disponible" : <><MessageCircle size={17}/> Consultar</>}
                    </button> : line.quantity ? <div className={styles.row}>
                      <div className={styles.step}>
                        <button type="button" aria-label={"Restar " + p.code} disabled={saving} onClick={() => adjust(p, line.quantity - 1)}><Minus size={17} /></button>
                        <strong>{line.quantity}</strong>
                        <button type="button" aria-label={"Sumar " + p.code} disabled={saving || line.quantity >= line.max}
                          onClick={() => adjust(p, line.quantity + 1)}><Plus size={17} /></button>
                      </div>
                      <strong>{money(line.subtotal)}</strong>
                    </div> : <button type="button" className={styles.choose} disabled={saving || !line.max}
                      onClick={() => adjust(p, 1)} aria-label={"Seleccionar " + p.code}>
                      {line.max ? <><Plus size={18} /> Seleccionar</> : p.stock ? "Máximo en carrito" : "Agotado"}
                    </button>}
                  </div>
                </article>;
              })}
              {!review && visible.length > limit && <button type="button" className={styles.more} onClick={() => setLimit(n => n + pageSize)}>
                Ver más productos ({visible.length - limit})
              </button>}
            </>}
          </>}
        </div>
        {asking ? <footer className={styles.footer}>
          <div aria-live="polite">
            <strong>{references.length} de {webPreviewSize}</strong>
            <span>{references.length === 1 ? "modelo" : "modelos"}</span>
          </div>
          <button type="button" disabled={chatBusy || !references.length}
            onClick={() => {
              const message = galleryRequest(references);
              if (message && !chatBusy) {
                setCategory(""); setShared([]); setQuery(""); setLimit(pageSize);
                consult?.(message);
              }
            }}>
            <MessageCircle size={18}/> Volver al chat
          </button>
        </footer> : !!selected.length && <footer className={styles.footer}>
          <div aria-live="polite"><span>{count} {count === 1 ? "unidad" : "unidades"}</span><strong>{money(total)}</strong></div>
          <button type="button" disabled={saving} onClick={() => review ? void confirm() : setReview(true)}>
            {review ? <ShoppingCart size={18} /> : <ShoppingBag size={18} />}
            {saving ? "Verificando…" : review ? "Generar mi pedido" : "Revisar selección"}
          </button>
        </footer>}
      </div>}
    </dialog>
  );
}
