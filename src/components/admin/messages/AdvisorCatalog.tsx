"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Check, ChevronDown, Copy, Eye, EyeOff, Layers, Send, ShoppingBag, X, ZoomIn } from "lucide-react";
import styles from "./advisor-catalog.module.css";
import { advisorQuote } from "@/lib/advisor-quote";
import { catalogKey, groupWebProducts, type WebProduct } from "@/lib/web-catalog";
import { catalogPortalUrl } from "@/lib/web-assistant-shortcuts";
import { QuoteDocuments, type QuoteChat } from "./QuoteDocuments";

type Product = {
  id: string;
  code: string;
  name: string;
  brand: string | null;
  stock: number;
  price: number;
  bulk: number | null;
  min: number;
  images: string[];
  webImages?: string[];
};
type Picked = { p: Product; url: string };
type Props = {
  chat: QuoteChat;
  customer: string;
  compact?: boolean;
  textOnly?: boolean;
  web?: boolean;
  disabled: boolean;
  blockedReason?: string;
  uploadEndpoint?: string;
  upload?: (file: File) => Promise<string>;
  send: (text: string, media?: string, type?: string) => Promise<void>;
};
const money = (n: number) => "S/ " + n.toFixed(2);
const caption = (p: Product) =>
  p.name +
  " (" +
  p.code +
  ")\n" +
  money(p.price) +
  " por unidad." +
  (p.bulk ? " Desde " + p.min + " unidades, " + money(p.bulk) + " c/u." : "");
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const endpoint = "/api/admin/conversations/catalog";
async function catalog(
  signal: AbortSignal,
  codes: string[] = [],
): Promise<Product[]> {
  const query = new URLSearchParams();
  for (const code of codes) query.append("code", code);
  const r = await fetch(endpoint + (codes.length ? "?" + query : ""), {
    signal,
    cache: "no-store",
  });
  if (!r.ok) throw Error("No se pudo consultar el catálogo.");
  return r.json();
}
async function imageFile(url: string, signal: AbortSignal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw Error("No se pudo abrir la foto.");
  const bitmap = await createImageBitmap(await r.blob());
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const jpg = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!jpg || jpg.size > 5 * 1024 * 1024)
    throw Error("No se pudo preparar la imagen para enviar.");
  return new File([jpg], "producto.jpg", { type: "image/jpeg" });
}

export function ShareCategoryCatalog({ disabled, blockedReason, send, expanded = false, hiddenIds }:
  Pick<Props, "disabled" | "blockedReason" | "send"> & { expanded?: boolean; hiddenIds?: ReadonlySet<string> }) {
  const [groups, setGroups] = useState<{ name: string; ids: string[] }[]>();
  const [choices, setSelected] = useState<string[]>([]);
  const categories = useMemo(() => groups?.map(({ name, ids }) => ({
    name, count: hiddenIds?.size ? ids.filter(id => !hiddenIds.has(id)).length : ids.length,
  })).filter(category => category.count > 0), [groups, hiddenIds]);
  const selected = choices.filter(name => categories?.some(category => category.name === name));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const action = useRef(false);
  const visible = categories?.filter(category => catalogKey(category.name).includes(catalogKey(query)));
  const link = new URL(catalogPortalUrl);
  if (selected.length) link.searchParams.set("categorias", selected.map(catalogKey).join(","));

  async function load() {
    if (loading) return;
    setLoading(true);
    setLoadError(false);
    try {
      const response = await fetch("/api/shop-assistant/catalog", { signal: AbortSignal.timeout(15_000), cache: "no-store" });
      if (!response.ok) throw Error();
      const data: { products: WebProduct[] } = await response.json();
      setGroups(groupWebProducts(data.products).map(({ name, items }) => ({ name, ids: items.map(p => p.id) }))
        .sort((a, b) => a.name.localeCompare(b.name, "es")));
    } catch { setLoadError(true); }
    finally { setLoading(false); }
  }
  function toggle(name: string) {
    setStatus("");
    setSelected(current => current.includes(name) ? current.filter(item => item !== name) : [...current, name]);
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link.href);
      setStatus("Enlace copiado.");
    } catch { setStatus("No se pudo copiar. Abre la vista previa y copia la dirección."); }
  }
  async function share() {
    if (action.current || disabled || !selected.length) return;
    action.current = true;
    setBusy(true);
    setStatus("");
    try {
      await send("Aquí puedes ver los productos de las categorías que nos pediste. " + link.href);
      setStatus("Enlace del catálogo enviado.");
      setSelected([]);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo enviar el catálogo.");
    } finally {
      action.current = false;
      setBusy(false);
    }
  }
  return <details className={styles.categoryShare} open={expanded || undefined} data-direct-categories={expanded || undefined} onToggle={event => {
    if (event.currentTarget.open && !categories) void load();
  }}>
    <summary>
      <Layers size={17} aria-hidden="true" />
      <span>Catálogo por categorías</span>
      {!!selected.length && <span className={styles.categoryCount}>{selected.length}</span>}
      <ChevronDown size={16} className={styles.categoryChevron} aria-hidden="true" />
    </summary>
    <div className={styles.categoryBody}>
      <label className={styles.search}><Search size={16} aria-hidden="true" /><input type="search"
        aria-label="Buscar categoría" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar categoría" /></label>
      {loading ? <small role="status">Cargando categorías…</small> : loadError ?
        <button type="button" onClick={() => void load()}>Reintentar carga</button> :
        <div className={styles.categoryChoices} role="group" aria-label="Selecciona una o más categorías">
          {visible?.map(category => {
            const checked = selected.includes(category.name);
            return <button key={category.name} type="button" className={styles.categoryChoice}
              aria-pressed={checked} disabled={busy} onClick={() => toggle(category.name)}>
              <span className={styles.categoryTick} aria-hidden="true">{checked && <Check size={13} />}</span>
              <span>{category.name}<small>{category.count} {category.count === 1 ? "producto" : "productos"}</small></span>
            </button>;
          })}
          {visible?.length === 0 && <small role="status">{query.trim() ? "No hay categorías con ese nombre." : "El catálogo está vacío."}</small>}
        </div>}
      {!!selected.length && <div className={styles.categorySelected}>
        {selected.map(name => <button type="button" key={name} disabled={busy} onClick={() => toggle(name)}
          aria-label={"Quitar " + name}><span>{name}</span><X size={13} aria-hidden="true" /></button>)}
      </div>}
      <button type="button" className={styles.primary} disabled={disabled || busy || !selected.length} onClick={() => void share()}>
        <Send size={15} aria-hidden="true" /> {busy ? "Enviando…" : "Enviar catálogo"}{selected.length ? " (" + selected.length + ")" : ""}
      </button>
      {disabled && <small>{blockedReason ?? "Toma el chat para enviar el enlace."}</small>}
      {!!selected.length && <div className={styles.categoryExtras}>
        <a href={link.href} target="_blank" rel="noopener noreferrer">Vista previa</a>
        <button type="button" onClick={() => void copyLink()}><Copy size={14} aria-hidden="true" /> Copiar enlace</button>
      </div>}
      {status && <small role="status">{status}</small>}
    </div>
  </details>;
}

export function AdvisorCatalog({
  chat,
  customer,
  compact,
  textOnly,
  web,
  disabled,
  blockedReason,
  uploadEndpoint,
  upload,
  send,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmHide = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Product>();
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [hideError, setHideError] = useState("");
  const [query, setQuery] = useState("");
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<Picked[]>([]);
  const [found, setFound] = useState<{
    q: string;
    codes: Set<string>;
    failed?: boolean;
  }>();
  const search = query.trim();
  const searching = ready && search.length >= 2 && found?.q !== search;
  useEffect(() => {
    if (!ready || search.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(endpoint + "?q=" + encodeURIComponent(search), {
          signal: ctrl.signal,
          cache: "no-store",
        });
        if (!res.ok) throw Error();
        const codes: string[] = await res.json();
        if (!ctrl.signal.aborted)
          setFound({ q: search, codes: new Set(codes) });
      } catch {
        if (!ctrl.signal.aborted)
          setFound({ q: search, codes: new Set(), failed: true });
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [ready, search]);
  const lightbox = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<Picked>();
  const [large, setLarge] = useState(false);
  const marked =
    !!photo &&
    selected.some((x) => x.p.code === photo.p.code && x.url === photo.url);
  const [rows, setRows] = useState<Product[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(12);
  const [preview, setPreview] = useState(false);
  const [quoting, setQuoting] = useState(!!textOnly);
  const photosAvailable = selected.length > 0 && selected.every(item => item.url);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const unique = Array.from(
    new Map(selected.map((x) => [x.p.code, x.p])).values(),
  );
  const quote = advisorQuote(unique, counts);
  const quoteLines = quote ? unique.map(p => {
    const quantity = counts[p.code] ?? 1;
    const price = p.bulk && quantity >= p.min ? p.bulk : p.price;
    return {code:p.code, quantity, priceCents:Math.round(price*100)};
  }) : [];
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const allowed = useRef(!disabled);
  useEffect(() => {
    allowed.current = !disabled;
  }, [disabled]);
  useEffect(() => () => controller.current?.abort(), []);
  async function load() {
    if (lock.current) return;
    controller.current?.abort();
    const ctrl = (controller.current = new AbortController());
    setStatus("Cargando catálogo…");
    try {
      const data = await catalog(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setRows(data);
      setReady(true);
      setStatus("");
    } catch {
      if (!ctrl.signal.aborted)
        setStatus("No se pudo cargar. Vuelve a buscar.");
    }
  }
  const index = useMemo(
    () =>
      rows.map((p) => ({
        p,
        key: normalize([p.code, p.name, p.brand].join(" ")).replaceAll(" ", ""),
      })),
    [rows],
  );
  const matches = useMemo(() => {
    const q = normalize(query);
    const tokens = q.split(" ");
    const score = (p: Product) =>
      Number(p.stock > 0) +
      4 *
        Number(normalize(p.code).replaceAll(" ", "") === q.replaceAll(" ", ""));
    const rank = new Map(
      found?.q === search
        ? Array.from(found.codes, (code, i) => [code, i] as const)
        : [],
    );
    return index
      .filter((x) =>
        found?.q === search && found.codes.size
          ? found.codes.has(x.p.code) ||
            normalize(x.p.code).replaceAll(" ", "") === q.replaceAll(" ", "")
          : tokens.every((t) => x.key.includes(t)),
      )
      .map((x) => x.p)
      .sort(
        (a, b) =>
          score(b) - score(a) ||
          (rank.get(a.code) ?? 0) - (rank.get(b.code) ?? 0),
      );
  }, [query, index, found, search]);
  function toggle(p: Product, url: string) {
    setStatus("");
    setSelected((old) =>
      old.some((x) => x.p.code === p.code && x.url === url)
        ? old.filter((x) => x.p.code !== p.code || x.url !== url)
        : [...old, { p, url }],
    );
  }
  async function hideProduct() {
    if (!target || busy || lock.current) return;
    lock.current = true;
    setBusy(true);
    setHideError("");
    const { id, code } = target;
    try {
      const result = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "hide", id, code }),
        signal: AbortSignal.timeout(15_000),
      });
      if (result.status === 403) {
        setHideError("Revisa tu sesión y tus permisos para ocultar productos.");
        return;
      }
      if (result.status !== 204 && result.status !== 409) throw Error();
      setRows(current => current.filter(p => p.id !== id));
      setSelected(current => current.filter(item => item.p.id !== id));
      setCounts(current => {
        const next = { ...current };
        delete next[code];
        return next;
      });
      setHiddenIds(current => new Set(current).add(id));
      confirmHide.current?.close();
      setStatus(result.status === 204
        ? `${code} se ocultó de la tienda y los catálogos.`
        : `${code} ya no está disponible en este catálogo.`);
    } catch {
      setHideError("No se pudo confirmar el cambio. Vuelve a intentarlo.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (disabled || lock.current || !selected.length) return;
    if (!quoting && !photosAvailable) return;
    lock.current = true;
    setBusy(true);
    controller.current?.abort();
    const ctrl = (controller.current = new AbortController());
    const { signal } = ctrl;
    let sent = 0;
    try {
      setStatus("Verificando precios y stock…");
      const fresh = await catalog(
        signal,
        selected.map((x) => x.p.code),
      );
      for (const { p, url } of selected) {
        const item = fresh.find((r) => r.code === p.code);
        if (
          !item ||
          item.stock < 1 ||
          caption(item) !== caption(p) ||
          (url && !(web ? item.webImages : item.images)?.includes(url))
        ) {
          setReady(false);
          setRows([]);
          setSelected([]);
          setPreview(false);
          throw Error("El catálogo cambió. Busca y selecciona nuevamente.");
        }
      }
      if (quoting) {
        const current = advisorQuote(
          unique.map((p) => fresh.find((x) => x.code === p.code)!),
          counts,
        );
        if (!quote || current !== quote || quote.length > 1000) {
          setReady(false);
          setRows([]);
          setSelected([]);
          setPreview(false);
          throw Error("Revisa las cantidades y el stock.");
        }
        signal.throwIfAborted();
        if (!allowed.current) throw Error("El chat no está disponible.");
        await send(quote);
        setSelected([]);
        setCounts({});
        setPreview(false);
        setStatus("Cotización enviada. Espera la confirmación del cliente.");
        return;
      }
      for (const { url } of selected) {
        setStatus("Enviando " + (sent + 1) + " de " + selected.length + "…");
        let media: string | undefined;
        if (web) media = url;
        else {
          const file = await imageFile(url, signal);
          signal.throwIfAborted();
          if (upload) media = await upload(file);
          else {
            const form = new FormData();
            form.append("file", file);
            form.append("folder", "documents");
            const r = await fetch(uploadEndpoint || "/api/admin/uploads", {
              method: "POST",
              body: form,
              signal,
            });
            if (r.ok) media = (await r.json()).url;
          }
          if (!media) throw Error("No se pudo adjuntar la foto.");
        }
        signal.throwIfAborted();
        if (!allowed.current && !upload)
          throw Error("El chat ya no permite enviar mensajes.");
        await send("", media, "IMAGE");
        sent++;
        setSelected((old) => old.slice(1));
      }
      setStatus("Envíos confirmados por el sistema · " + sent);
      setPreview(false);
    } catch (e) {
      if (!signal.aborted)
        setStatus(
          (e instanceof Error ? e.message : "Envío interrumpido.") +
            " Revisa el chat antes de repetir.",
        );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const panel = (
    <section
      className={styles.panel}
      aria-label="Catálogo para la conversación"
    >
      <div className={styles.head}>
        <strong>Productos</strong>
        {ready && !preview && (
          <small>
            {searching
              ? "Buscando…"
              : matches.length === 1
                ? "1 resultado"
                : matches.length + " resultados"}
          </small>
        )}
        {compact && (
          <button
            type="button"
            disabled={busy}
            aria-label="Cerrar catálogo"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        )}
      </div>
      {!preview && <ShareCategoryCatalog disabled={disabled || busy} blockedReason={blockedReason} send={send} hiddenIds={hiddenIds} />}
      {!preview && <QuoteDocuments chat={chat} customer={customer} disabled={disabled}
        send={send} upload={upload} setBusy={setBusy}/>}
      {!preview && (
        <label className={styles.search}>
          <Search size={16} />
          <input
            type="search"
            maxLength={100}
            placeholder="Modelo, código o nombre"
            aria-label="Buscar productos"
            value={query}
            onFocus={() => {
              if (!ready) void load();
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(12);
              if (!ready && !status) void load();
            }}
          />
        </label>
      )}
      {preview && <strong>Enviar a {customer}</strong>}
      {preview && !textOnly && (
        <div className={styles.head}>
          <button
            type="button"
            disabled={busy || !photosAvailable}
            aria-pressed={!quoting}
            onClick={() => setQuoting(false)}
          >
            Fotos
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={quoting}
            onClick={() => setQuoting(true)}
          >
            Carrito de cotización
          </button>
        </div>
      )}
      <div className={styles.list}>
        {preview && quoting ? (
          <>
            {unique.map((p) => (
              <div className={styles.head} key={p.code}>
                <label>
                  {p.code} · Cant.{" "}
                  <input
                    aria-label={"Cantidad " + p.code}
                    type="number"
                    min={1}
                    max={p.stock}
                    style={{ width: 70 }}
                    disabled={busy}
                    value={counts[p.code] ?? 1}
                    onChange={(e) =>
                      setCounts({ ...counts, [p.code]: Number(e.target.value) })
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSelected(selected.filter((x) => x.p.code !== p.code));
                    if (unique.length === 1) setPreview(false);
                  }}
                >
                  Quitar
                </button>
              </div>
            ))}
            <div className={styles.row}>
              {!quote
                ? "Comprueba cantidades y stock."
                : quote.length > 1000
                  ? "El resumen supera el límite de texto. Puedes enviar el PDF."
                  : quote}
            </div>
          </>
        ) : preview ? (
          selected.map(({ p, url }) => (
            <div className={styles.row} key={p.code + url}>
              {url && <Photo url={url} big />}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  toggle(p, url);
                  if (selected.length === 1) setPreview(false);
                }}
              >
                Quitar
              </button>
            </div>
          ))
        ) : (
          ready && (
            <>
              {found?.q === search && found.failed && (
                <small>Búsqueda parcial. Revisa la conexión.</small>
              )}
              {!searching && !matches.length && (
                <small>Sin coincidencias. Prueba con parte del modelo.</small>
              )}
              {matches.slice(0, limit).map((p) => {
                const photos = web ? p.webImages ?? [] : p.images;
                return (
                <article className={styles.item} key={p.code}>
                  <div className={styles.productTitle}>
                    <strong>{p.name}</strong>
                    <button type="button" className={styles.hideProduct} disabled={busy}
                      title="Ocultar de la tienda y los catálogos"
                      aria-label={`Ocultar ${p.code} de la tienda y los catálogos`}
                      aria-haspopup="dialog"
                      onClick={() => {
                        setTarget(p);
                        setHideError("");
                        confirmHide.current?.showModal();
                      }}>
                      <Eye size={18} aria-hidden="true" />
                    </button>
                  </div>
                  <div className={styles.head}>
                    <b>{p.code}</b>
                    <small>
                      {p.stock === 1
                        ? "1 disponible"
                        : p.stock > 0
                          ? p.stock + " disponibles"
                          : "Agotado"}
                    </small>
                  </div>
                  <div>
                    {p.price > 1 ? money(p.price) : "Consultar precio"}
                    {p.bulk && " · " + p.min + " o más a " + money(p.bulk)}
                  </div>
                  <div className={styles.photos}>
                    {(photos.length ? photos : [""]).map((url, i) => {
                      const picked = selected.some(
                        (x) => x.p.code === p.code && x.url === url,
                      );
                      return (
                        <div key={url} className={styles.thumb}>
                          <button
                            type="button"
                            aria-label={
                              "Seleccionar foto " + (i + 1) + " de " + p.name
                            }
                            aria-pressed={picked}
                            disabled={
                              busy ||
                              p.stock < 1 ||
                              p.price <= 1 ||
                              (!picked && selected.length >= 10)
                            }
                            onClick={() => toggle(p, url)}
                          >
                              {url ? <Photo url={url} /> : "Solo cotización"}
                            {picked && <Check size={16} />}
                          </button>
                          {url && (
                            <button
                              type="button"
                              className={styles.zoom}
                              title="Ampliar foto"
                              aria-label={
                                "Ampliar foto " + (i + 1) + " de " + p.name
                              }
                              onClick={() => {
                                setPhoto({ p, url });
                                setLarge(false);
                                lightbox.current?.showModal();
                              }}
                            >
                              <ZoomIn size={17} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </article>
                );
              })}
              {limit < matches.length && (
                <button type="button" onClick={() => setLimit(limit + 12)}>
                  Ver más productos
                </button>
              )}
            </>
          )
        )}
      </div>
      {ready && !preview && (
        <small>
          Selecciona hasta 10 fotos para{" "}
          {textOnly ? "cotizar" : "enviar o cotizar"}.
        </small>
      )}
      {preview && quoting && <QuoteDocuments key={JSON.stringify(quoteLines)}
        chat={chat} customer={customer} disabled={disabled} items={quoteLines} send={send}
        upload={upload} setBusy={setBusy} onSent={()=>{
          setStatus("Cotización PDF enviada a " + customer + ".");
          setSelected([]); setCounts({}); setPreview(false);
        }}/>}
      {selected.length > 0 && (
        <div className={styles.head}>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (preview) setPreview(false);
              else {
                setSelected([]);
                setCounts({});
              }
            }}
          >
            {preview ? "Volver" : "Limpiar"}
          </button>
          {!preview && !textOnly ? <>
            <button type="button" disabled={busy || disabled || !photosAvailable} onClick={() => { setQuoting(false); setPreview(true); }}>
              <Send size={14} /> Enviar solo fotos ({selected.length})
            </button>
            <button className={styles.primary} type="button" disabled={busy || disabled} onClick={() => { setQuoting(true); setPreview(true); }}>
              <ShoppingBag size={14} /> Generar cotización ({unique.length})
            </button>
          </> : <button
            className={preview && quoting ? undefined : styles.primary}
            type="button"
            disabled={busy || disabled || (preview && quoting && (!quote || quote.length > 1000))}
            onClick={() => (preview ? void submit() : setPreview(true))}
          >
            <Send size={14} />
            {preview ? (quoting ? "Enviar solo texto" : "Enviar") : "Generar cotización"} ({preview && quoting ? unique.length : selected.length})
          </button>}
        </div>
      )}
      <div role="status">{status}</div>
      <dialog ref={confirmHide} className={styles.confirmHide} aria-label="Ocultar producto"
        onCancel={event => { if (busy) event.preventDefault(); }}
        onClose={() => setTarget(undefined)}>
        <h2><EyeOff size={19} aria-hidden="true" /> ¿Ocultar producto?</h2>
        <strong>{target?.code} · {target?.name}</strong>
        <p>Dejará de aparecer en la tienda, en este menú y en los catálogos por categoría. Un administrador podrá volver a mostrarlo.</p>
        {hideError && <p role="alert">{hideError}</p>}
        <div>
          <button type="button" disabled={busy} onClick={() => confirmHide.current?.close()}>Cancelar</button>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void hideProduct()}>
            {busy ? "Ocultando…" : "Ocultar"}
          </button>
        </div>
      </dialog>
      <dialog
        className={styles.lightbox}
        aria-label="Foto ampliada"
        ref={lightbox}
        onClose={() => setPhoto(undefined)}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        {photo && (
          <div className={styles.viewer}>
            <div className={styles.head}>
              <strong>{photo.p.name}</strong>
              <button
                type="button"
                aria-label="Cerrar foto"
                onClick={() => lightbox.current?.close()}
              >
                <X size={20} />
              </button>
            </div>
            <div className={styles.full}>
              <button
                type="button"
                aria-label={large ? "Ajustar foto" : "Acercar foto"}
                aria-pressed={large}
                onClick={() => setLarge(!large)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt={photo.p.name} src={photo.url} />
              </button>
            </div>
            <div className={styles.head}>
              <button type="button" onClick={() => setLarge(!large)}>
                {large ? "Ajustar" : "Acercar"}
              </button>
              <button
                className={styles.primary}
                type="button"
                disabled={
                  busy ||
                  photo.p.stock < 1 ||
                  photo.p.price <= 1 ||
                  (!marked && selected.length >= 10)
                }
                onClick={() => {
                  toggle(photo.p, photo.url);
                  lightbox.current?.close();
                }}
              >
                {marked ? "Quitar selección" : "Seleccionar foto"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
  return compact ? (
    <>
      <button
        type="button"
        className={styles.open}
        disabled={disabled}
        onClick={() => {
          dialog.current?.showModal();
          if (!ready) void load();
        }}
      >
        <ShoppingBag size={15} /> Productos {selected.length || ""}
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        {panel}
      </dialog>
    </>
  ) : (
    panel
  );
}
function Photo({ url, big }: { url: string; big?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt="Foto del producto"
      loading="lazy"
      width={big ? 180 : 64}
      height={big ? 180 : 76}
    />
  );
}
