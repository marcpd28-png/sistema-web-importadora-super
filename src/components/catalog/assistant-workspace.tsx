"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, Bot, Check, ChevronLeft, ChevronRight, Minus, Package, Plus, RotateCcw, Send, ShoppingBag, Sparkles, Trash2, X } from "lucide-react";
import { isCartStoreHydrated, rehydrateCartStore, useCartStore } from "./cart-store";
import { MessageText, ProductActions } from "./store-assistant";
import type { ShopAssistantProductCard, ShopAssistantReply } from "@/lib/shop-assistant-types";
import styles from "./assistant-workspace.module.css";

type ChatMessage = ShopAssistantReply & { id: string; role: "user" | "assistant" };
type AssistantWorkspaceProps = { businessName: string; currencySymbol: string };
const newId = () => crypto.randomUUID();
const assistantSessionStorageKey = "importaciones-super:assistant-session";

function linePrice(item: ReturnType<typeof useCartStore.getState>["items"][number]) {
  if (item.mode === "box" && item.boxPrice !== null) return Number(item.boxPrice);
  const unit = Number(item.unitPrice);
  if (item.wholesalePrice !== null && item.quantity >= item.wholesaleMinQty) return Number(item.wholesalePrice);
  return unit;
}

function money(value: number, symbol: string) {
  return `${symbol} ${value.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ProductCarousel({ products, currencySymbol, onPreview }: { products: ShopAssistantProductCard[]; currencySymbol: string; onPreview: (product: ShopAssistantProductCard) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const move = (direction: -1 | 1) => track.current?.scrollBy({ left: direction * 292, behavior: "smooth" });

  return <section className={styles.carousel} aria-label="Productos disponibles">
    <div className={styles.carouselHeading}>
      <span>{products.length} modelo{products.length === 1 ? "" : "s"} disponible{products.length === 1 ? "" : "s"}</span>
      <div>
        <button type="button" onClick={() => move(-1)} aria-label="Ver modelos anteriores"><ChevronLeft size={16} /></button>
        <button type="button" onClick={() => move(1)} aria-label="Ver más modelos"><ChevronRight size={16} /></button>
      </div>
    </div>
    <div className={styles.carouselTrack} ref={track}>
      {products.map((product) => {
        const displayName = product.name.replace(/^\s*\([^)]+\)\s*/, "");
        return <article key={product.id} className={styles.productCard}>
        <button type="button" className={styles.productImage} onClick={() => onPreview(product)} aria-label={`Ampliar imagen de ${displayName}`}>
          {product.imageUrl ? <img src={product.imageUrl} alt={product.imageAlt || product.name} /> : <Package size={28} />}
        </button>
        <div className={styles.productMeta}>
          <small>{product.availabilityLabel}</small>
          <strong>{displayName}</strong>
          <b>{money(product.unitPriceValue, currencySymbol)}</b>
          {product.wholesalePriceValue !== null && <em>Mayorista desde {product.wholesaleMinQty} unid.</em>}
          <ProductActions product={product} />
        </div>
      </article>;
      })}
    </div>
  </section>;
}

export function AssistantWorkspace({ businessName, currencySymbol }: AssistantWorkspaceProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [note, setNote] = useState("");
  const [delivery, setDelivery] = useState<"pickup" | "delivery">("pickup");
  const [shared, setShared] = useState(false);
  const [previewProduct, setPreviewProduct] = useState<ShopAssistantProductCard | null>(null);
  const active = useRef<AbortController | null>(null);
  const chatBody = useRef<HTMLDivElement>(null);
  const items = useCartStore((state) => state.items);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const removeItem = useCartStore((state) => state.removeItem);

  useEffect(() => {
    void (async () => {
      if (!isCartStoreHydrated()) await rehydrateCartStore();
      const saved = sessionStorage.getItem(assistantSessionStorageKey);
      const fromUrl = new URLSearchParams(window.location.search).get("s");
      const value = fromUrl && /^[0-9a-f-]{36}$/i.test(fromUrl) ? fromUrl : saved && /^[0-9a-f-]{36}$/i.test(saved) ? saved : newId();
      sessionStorage.setItem(assistantSessionStorageKey, value);
      setSessionId(value);
      try {
        const response = await fetch(`/api/shop-assistant/history?sessionId=${encodeURIComponent(value)}`, { cache: "no-store" });
        const payload = await response.json() as { messages?: ChatMessage[] };
        if (response.ok && Array.isArray(payload.messages)) setMessages(payload.messages.filter((message) => message && typeof message.text === "string"));
      } catch { /* The local conversation remains available even if history is unavailable. */ }
      setRestoring(false);
    })();
    return () => active.current?.abort();
  }, []);

  useEffect(() => { if (chatBody.current) chatBody.current.scrollTop = chatBody.current.scrollHeight; }, [messages, loading]);

  useEffect(() => {
    if (!previewProduct) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setPreviewProduct(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [previewProduct]);

  const total = useMemo(() => items.reduce((sum, item) => sum + linePrice(item) * item.quantity, 0), [items]);
  const deliveryCost = delivery === "delivery" ? 10 : 0;
  const grandTotal = total + deliveryCost;

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || !sessionId || loading) return;
    const controller = new AbortController();
    active.current = controller;
    const userMessage: ChatMessage = { id: newId(), role: "user", text: message };
    setMessages((current) => [...current, userMessage]);
    setDraft(""); setLoading(true); setShared(false);
    try {
      const response = await fetch("/api/shop-assistant", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ message, presentation: "web-carousel", context: { sessionId }, recentMessages: [...messages, userMessage].slice(-6).map((item) => ({ role: item.role, text: item.text.slice(0, 1600) })) }),
      });
      if (!response.ok) throw new Error("assistant_unavailable");
      const reply = await response.json() as ShopAssistantReply;
      setMessages((current) => [...current, { ...reply, id: newId(), role: "assistant" }]);
    } catch {
      setMessages((current) => [...current, { id: newId(), role: "assistant", text: "No pude consultar el catálogo en este momento. Inténtalo nuevamente o pide apoyo a un asesor." }]);
    } finally { if (active.current === controller) active.current = null; setLoading(false); }
  }, [loading, messages, sessionId]);

  const reset = () => {
    const next = newId();
    sessionStorage.setItem(assistantSessionStorageKey, next);
    window.history.replaceState(null, "", "/asistente");
    setSessionId(next); setMessages([]); setDraft(""); setNote(""); setShared(false);
  };

  const summary = items.length
    ? `${items.map((item) => `${item.quantity}× ${item.name}`).join(" · ")} · ${delivery === "delivery" ? "Envío por confirmar" : "Recojo en tienda"} · Total ${money(grandTotal, currencySymbol)}`
    : "Aún no agregaste productos a tu pedido.";

  return <main className={styles.page}>
    <header className={styles.topbar}>
      <Link href="/" className={styles.back}><ArrowLeft size={17} /> Volver a la tienda</Link>
      <div className={styles.brand}><span><Sparkles size={16} /></span><strong>{businessName}</strong><small>Asistente con IA</small></div>
      <button type="button" className={styles.newChat} onClick={reset}><RotateCcw size={16} /> Nueva consulta</button>
    </header>

    <section className={styles.layout}>
      <section className={styles.chat} aria-label="Conversación con el asistente">
        <div className={styles.chatIntro}>
          <div className={styles.orb}><Bot size={26} /></div>
          <div><p>ASISTENTE DE COMPRA</p><h1>Pregunta, compara y arma tu pedido.</h1><span>Tu conversación y pedido se guardan para que puedas continuar luego.</span></div>
        </div>
        <div className={styles.chatBody} ref={chatBody}>
          {!messages.length && !restoring && <div className={styles.welcome}>
            <strong>¿Qué estás buscando hoy?</strong>
            <p>Puedo mostrarte productos disponibles, resolver dudas y ayudarte a cotizar por mayor.</p>
            <div>{["Busco parlantes", "¿Cómo compro al por mayor?", "¿Qué ofertas tienen?"].map((prompt) => <button key={prompt} type="button" onClick={() => void send(prompt)}>{prompt}</button>)}</div>
          </div>}
          {messages.map((message) => <article key={message.id} className={message.role === "user" ? styles.customerMessage : styles.botMessage}>
            <span>{message.role === "user" ? "TÚ" : "ASISTENTE IA"}</span><MessageText text={message.text} />
            {message.role === "assistant" && message.products?.length ? <ProductCarousel products={message.products} currencySymbol={currencySymbol} onPreview={setPreviewProduct} /> : null}
          </article>)}
          {loading && <div className={styles.thinking}><i /><i /><i /> Consultando catálogo y reglas de venta…</div>}
        </div>
        <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void send(draft); }}>
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={1} maxLength={1200} placeholder="Pregunta por un producto, precio, entrega o garantía…" aria-label="Mensaje para el asistente" />
          <button type="submit" disabled={!draft.trim() || loading || !sessionId} aria-label="Enviar mensaje"><ArrowUp size={19} /></button>
        </form>
      </section>

      <aside className={styles.order} aria-label="Pedido editable">
        <div className={styles.orderHeader}><div><span>MI PEDIDO</span><h2>Resumen editable</h2></div><ShoppingBag size={21} /></div>
        <div className={styles.orderLines}>
          {!items.length ? <div className={styles.emptyOrder}><Package size={27} /><p>Los productos que agregues desde el asistente aparecerán aquí.</p></div> : items.map((item) => <article key={item.key} className={styles.orderLine}>
            <div className={styles.lineTop}><strong>{item.name}</strong><button type="button" onClick={() => removeItem(item.key)} aria-label={`Quitar ${item.name}`}><Trash2 size={15} /></button></div>
            <small>{money(linePrice(item), currencySymbol)} c/u</small>
            <div className={styles.lineControls}><div><button type="button" onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label="Reducir cantidad"><Minus size={14} /></button><b>{item.quantity}</b><button type="button" onClick={() => setQuantity(item.key, item.quantity + 1)} aria-label="Aumentar cantidad"><Plus size={14} /></button></div><strong>{money(linePrice(item) * item.quantity, currencySymbol)}</strong></div>
          </article>)}</div>
        <div className={styles.delivery}><label><input type="radio" checked={delivery === "pickup"} onChange={() => setDelivery("pickup")} /> Recojo en tienda <b>Gratis</b></label><label><input type="radio" checked={delivery === "delivery"} onChange={() => setDelivery("delivery")} /> Envío a domicilio <b>{money(10, currencySymbol)}</b></label></div>
        <label className={styles.note}><span>Nota para el pedido</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ej.: entregar por la tarde" maxLength={300} rows={2} /></label>
        <div className={styles.total}><span>Total estimado</span><strong>{money(grandTotal, currencySymbol)}</strong><small>Stock y costo de envío se confirman antes del pago.</small></div>
        <button type="button" className={styles.share} disabled={!items.length} onClick={() => setShared(true)}><Send size={17} /> Enviar resumen a WhatsApp</button>
        {shared && <div className={styles.shared} role="status"><Check size={16} /><div><strong>Resumen preparado</strong><p>{summary}{note ? ` · Nota: ${note}` : ""}</p><small>En producción se enviará a la conversación de WhatsApp vinculada.</small></div></div>}
      </aside>
    </section>
    {previewProduct && <div className={styles.imagePreviewBackdrop} role="presentation" onClick={() => setPreviewProduct(null)}>
      <section className={styles.imagePreview} role="dialog" aria-modal="true" aria-label={`Imagen de ${previewProduct.name}`} onClick={(event) => event.stopPropagation()}>
        <button type="button" className={styles.closePreview} onClick={() => setPreviewProduct(null)} aria-label="Cerrar imagen"><X size={18} /></button>
        {previewProduct.imageUrl ? <img src={previewProduct.imageUrl} alt={previewProduct.imageAlt || previewProduct.name} /> : <Package size={44} />}
        <strong>{previewProduct.name.replace(/^\s*\([^)]+\)\s*/, "")}</strong>
      </section>
    </div>}
  </main>;
}
