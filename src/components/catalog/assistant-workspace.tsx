"use client";

import Link from "next/link";
import Image from "next/image";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowUpRight, BookOpen, Check, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, Clock3,
  EllipsisVertical, Headset, Maximize2, Minus, Package, Plus, RotateCcw, SendHorizontal,
  ShoppingCart, Smile, Store, Trash2, Truck, UserRound, X, Zap,
} from "lucide-react";
import { getPublicProductName } from "@/lib/product-name";
import type { ShopAssistantProductCard, ShopAssistantReply } from "@/lib/shop-assistant-types";
import { AssistantCatalog } from "./assistant-catalog";
import { useWebChat } from "./use-web-chat";
import { webSession } from "@/lib/web-assistant-session";
import { webPrompts } from "@/lib/web-assistant-shortcuts";
import { isCartStoreHydrated, rehydrateCartStore, useCartStore, type CartItem } from "./cart-store";
import { MessageText, ProductActions } from "./store-assistant";
import styles from "./assistant-workspace.module.css";

type ChatMessage = ShopAssistantReply & {
  id: string;
  role: "user" | "assistant";
  createdAt: string;
  agent?: boolean;
  status?: "pending" | "failed";
};
type AssistantWorkspaceProps = { businessName: string; currencySymbol: string };
type Overlay = "catalog" | "order" | "menu" | "prompts" | "contact" | ShopAssistantProductCard;

const promptIcons = [BookOpen, Truck, Headset];
const messageTime = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", hour12: false });

function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // A phone opening a local HTTP preview may only have getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, index) =>
    ([4, 6, 8, 10].includes(index) ? "-" : "") + byte.toString(16).padStart(2, "0")
  ).join("");
}

function dayLabel(date: Date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Hoy";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Ayer";
  return date.toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
}

function linePrice(item: CartItem) {
  if (item.mode === "box" && item.boxPrice !== null) return Number(item.boxPrice);
  if (item.wholesalePrice !== null && item.quantity >= item.wholesaleMinQty) return Number(item.wholesalePrice);
  return Number(item.unitPrice);
}

function money(value: number, symbol: string) {
  return `${symbol} ${value.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function Modal({ title, variant, close, children }: {
  title: string;
  variant: "sheet" | "preview" | "menu";
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const startY = useRef(0);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={`${styles.modal} ${styles[variant]}`} aria-label={title}
      onCancel={close} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div>
        {variant === "sheet" && (
          <div className={styles.grip} aria-hidden="true"
            onTouchStart={event => { startY.current = event.touches[0].clientY; }}
            onTouchEnd={event => { if (event.changedTouches[0].clientY - startY.current > 42) close(); }} />
        )}
        {variant !== "menu" && (
          <button type="button" className={styles.close} onClick={close} aria-label={variant === "preview" ? "Cerrar imagen" : "Cerrar"}>
            <X size={22} />
          </button>
        )}
        {children}
      </div>
    </dialog>
  );
}

function ProductCarousel({ products, currencySymbol, onPreview }: {
  products: ShopAssistantProductCard[];
  currencySymbol: string;
  onPreview: (product: ShopAssistantProductCard) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const [visible, setVisible] = useState(1);

  useEffect(() => {
    const row = track.current!;
    const update = () => {
      const first = row.children[0] as HTMLElement;
      const second = row.children[1] as HTMLElement | undefined;
      const step = second ? second.offsetLeft - first.offsetLeft : 0;
      const end = row.scrollWidth - row.clientWidth - row.scrollLeft <= 1;
      const perView = step ? Math.max(1, Math.floor((row.clientWidth - first.offsetLeft) / step)) : 1;
      setVisible(perView);
      setIndex(end ? Math.max(0, row.children.length - perView) : step ? Math.round(row.scrollLeft / step) : 0);
      setAtEnd(end);
    };
    const observer = new ResizeObserver(update);
    observer.observe(row);
    row.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, []);

  function move(delta: number) {
    const row = track.current!;
    const card = row.children[index + delta] as HTMLElement | undefined;
    if (card) row.scrollTo({ left: card.offsetLeft - (row.children[0] as HTMLElement).offsetLeft });
  }

  return (
    <section className={styles.carousel} aria-label="Productos disponibles" aria-roledescription="carrusel">
      <div className={styles.track} ref={track}>
        {products.map((product) => {
          const name = getPublicProductName(product.name);
          return (
            <article key={product.id} className={styles.card}>
              <button type="button" className={styles.photo} disabled={!product.imageUrl}
                onClick={() => onPreview(product)} aria-label={`Ampliar imagen de ${name}`}>
                {product.imageUrl ? <>
                  <Image unoptimized fill src={product.imageUrl} alt={product.imageAlt || name} />
                  <Maximize2 size={17} />
                </> : <Package size={42} />}
              </button>
              <ProductActions product={product} carousel>
                {quantity => {
                  const wholesale = product.wholesalePriceValue !== null && product.wholesalePriceValue > 0
                    && quantity >= product.wholesaleMinQty;
                  const price = wholesale ? product.wholesalePriceValue! : product.unitPriceValue;
                  return (
                    <div className={styles.productInfo}>
                      <h2 title={name}>{name}</h2>
                      <div>
                        <strong>{money(price, currencySymbol)}{wholesale && " c/u"}</strong>
                        <small data-stock={product.stockUnits > 0}>{product.availabilityLabel}</small>
                      </div>
                      {wholesale ? <p>Por mayor · {quantity} unid. por {money(quantity * price, currencySymbol)}</p>
                        : product.wholesalePriceValue !== null && (
                          <p>Desde {product.wholesaleMinQty} unid. a {money(product.wholesalePriceValue, currencySymbol)} c/u</p>
                        )}
                    </div>
                  );
                }}
              </ProductActions>
            </article>
          );
        })}
      </div>
      {products.length > 1 && !(index === 0 && atEnd) && (
        <div className={styles.navigation}>
          <button type="button" onClick={() => move(-1)} disabled={index === 0} aria-label="Ver modelos anteriores"><ChevronLeft size={19} /></button>
          <span aria-live="polite">{index + 1}{visible > 1 && `–${Math.min(products.length, index + visible)}`} de {products.length}</span>
          <button type="button" onClick={() => move(1)} disabled={atEnd} aria-label="Ver más modelos"><ChevronRight size={19} /></button>
        </div>
      )}
    </section>
  );
}

function Bubble({ message }: { message: ChatMessage }) {
  const outgoing = message.role === "user";
  return (
    <article className={outgoing ? styles.outgoing : styles.incoming} aria-label={outgoing ? "Tú" : message.agent ? "Asesor" : "Super Bot"}>
      {message.agent && <strong className={styles.agent}>Asesor</strong>}
      <MessageText text={message.text}>
        <span className={styles.stamp}>
          <time dateTime={message.createdAt}>{messageTime.format(new Date(message.createdAt))}</time>
          {outgoing && (message.status === "pending" ? <Clock3 size={13} aria-label="Enviando" />
            : message.status === "failed" ? <CircleAlert size={15} color="#ae2424" aria-label="No enviado" />
            : <CheckCheck size={17} strokeWidth={2.2} color="#159bd7" aria-label="Recibido por la tienda" />)}
        </span>
      </MessageText>
    </article>
  );
}

function Composer({ busy, send, showPrompts }: {
  busy: boolean;
  send: (text: string) => void;
  showPrompts?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [emojisOpen, setEmojisOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const field = input.current!;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [draft]);

  function submit() {
    if (!draft.trim() || busy) return;
    send(draft);
    setDraft("");
    setEmojisOpen(false);
    input.current?.focus({ preventScroll: true });
  }

  return (
    <form className={styles.composer} onSubmit={event => { event.preventDefault(); submit(); }}
      onKeyDown={event => { if (event.key === "Escape") setEmojisOpen(false); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEmojisOpen(false); }}>
      {emojisOpen && <div className={styles.emojis} aria-label="Emojis">
        {["👋", "😊", "👍", "🙌", "❤️", "🙏", "😍", "😄", "🤔", "🎧", "🛒", "📦"].map(emoji => (
          <button key={emoji} type="button" onPointerDown={event => event.preventDefault()} onClick={() => {
            const field = input.current!;
            if (draft.length - (field.selectionEnd - field.selectionStart) + emoji.length > field.maxLength) return;
            field.setRangeText(emoji, field.selectionStart, field.selectionEnd, "end");
            setDraft(field.value);
          }}>{emoji}</button>
        ))}
      </div>}
      <div className={styles.inputBar}>
        <button type="button" aria-label="Emojis" aria-expanded={emojisOpen}
          onPointerDown={event => { if (input.current === document.activeElement) event.preventDefault(); }}
          onClick={() => setEmojisOpen(!emojisOpen)}><Smile size={25} /></button>
        <textarea ref={input} value={draft} onChange={event => setDraft(event.target.value)}
          onFocus={() => setEmojisOpen(false)} onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1} maxLength={1200} placeholder="Mensaje" aria-label={showPrompts ? "Mensaje para el asistente" : "Mensaje para el asesor"} enterKeyHint="send" />
        {showPrompts && <button type="button" aria-label="Consultas rápidas" disabled={busy} onClick={() => { setEmojisOpen(false); showPrompts(); }}><Zap size={22} /></button>}
      </div>
      <button className={styles.send} type="submit" disabled={!draft.trim() || busy} aria-label="Enviar mensaje">
        <SendHorizontal size={24} />
      </button>
    </form>
  );
}

export function AssistantWorkspace({ businessName, currencySymbol }: AssistantWorkspaceProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const { timeline, label } = useWebChat(sessionId, messages);
  const [chatCode, setChatCode] = useState("");
  const [contactError, setContactError] = useState("");
  const [loading, setLoading] = useState(false);
  const [startedAt, setStartedAt] = useState("");
  const [note, setNote] = useState("");
  const [delivery, setDelivery] = useState<"pickup" | "delivery">("pickup");
  const [shared, setShared] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [lastReadAgent, setLastReadAgent] = useState<string>();
  const lastAgent = timeline.findLast(item => item.agent)?.id;
  function openCatalog() { setLastReadAgent(lastAgent); setOverlay("catalog"); }
  const active = useRef<AbortController | null>(null);
  const chatBody = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const items = useCartStore(state => state.items);
  const setQuantity = useCartStore(state => state.setQuantity);
  const removeItem = useCartStore(state => state.removeItem);

  useEffect(() => {
    const history = new AbortController();
    void (async () => {
      if (!isCartStoreHydrated()) await rehydrateCartStore();
      if (history.signal.aborted) return;
      const fromUrl = new URLSearchParams(window.location.search).get("s");
      const id = webSession(newId, fromUrl);

      let restored: ChatMessage[] = [];
      try {
        const response = await fetch("/api/shop-assistant/history", {
          headers: { "x-web-session": id },
          cache: "no-store", signal: history.signal,
        });
        const payload = await response.json() as { messages?: ChatMessage[]; chatCode?: string };
        if (history.signal.aborted) return;
        if (response.ok && Array.isArray(payload.messages)) {
          setChatCode(payload.chatCode ?? "");
          restored = payload.messages.filter(message => message && typeof message.text === "string")
            .map(message => ({ ...message, createdAt: message.createdAt || new Date().toISOString() }));
        }
      } catch { /* A failed history request should not prevent a new chat. */ }
      if (history.signal.aborted) return;
      setStartedAt(restored[0]?.createdAt || new Date().toISOString());
      setMessages(restored);
      setSessionId(id);
    })();
    return () => { history.abort(); active.current?.abort(); };
  }, []);

  useEffect(() => {
    const body = chatBody.current!;
    body.scrollTop = body.scrollHeight;
  }, [timeline, loading]);

  useEffect(() => {
    // iOS resizes the visual viewport when its keyboard opens, even with 100dvh.
    const viewport = window.visualViewport;
    const shell = page.current!;
    const body = chatBody.current!;
    let atBottom = true;
    function rememberPosition() {
      atBottom = body.scrollHeight - body.clientHeight - body.scrollTop < 48;
    }
    const observer = new ResizeObserver(() => {
      if (atBottom) body.scrollTop = body.scrollHeight;
    });
    observer.observe(body);
    body.addEventListener("scroll", rememberPosition);
    function fitKeyboard() {
      if (!viewport || viewport.scale !== 1) return;
      shell.style.setProperty("--visible-height", `${viewport.height}px`);
      shell.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
    }
    fitKeyboard();
    viewport?.addEventListener("resize", fitKeyboard);
    viewport?.addEventListener("scroll", fitKeyboard);
    return () => {
      observer.disconnect();
      body.removeEventListener("scroll", rememberPosition);
      viewport?.removeEventListener("resize", fitKeyboard);
      viewport?.removeEventListener("scroll", fitKeyboard);
    };
  }, []);

  const total = items.reduce((sum, item) => sum + linePrice(item) * item.quantity, 0);
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const grandTotal = money(total + (delivery === "delivery" ? 10 : 0), currencySymbol);
  const busy = loading || !sessionId;

  async function send(text: string) {
    const message = text.trim();
    if (!message || !sessionId || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const userMessage: ChatMessage = {
      id: newId(), role: "user", text: message, createdAt: new Date().toISOString(),
    };
    setMessages(current => [...current, { ...userMessage, status: "pending" }]);
    setLoading(true);
    setShared(false);
    let reply: ShopAssistantReply & { createdAt?: string };
    let failed = false;
    try {
      const response = await fetch("/api/shop-assistant", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({
          message, presentation: "web-carousel", context: { sessionId },
          recentMessages: messages.filter(item => !item.agent).slice(-24).map(item => ({ role: item.role, text: item.text.slice(0, 1600) })),
        }),
      });
      if (!response.ok) throw new Error("assistant_unavailable");
      reply = await response.json() as ShopAssistantReply;
      if (typeof reply.text !== "string") throw new Error("invalid_response");
    } catch {
      failed = true;
      reply = { text: "No pude consultar el catálogo en este momento. Inténtalo nuevamente o pide apoyo a un asesor." };
    }
    if (controller.signal.aborted) return;
    active.current = null;
    if (reply.chatCode) setChatCode(reply.chatCode);
    const createdAt = reply.createdAt || new Date().toISOString();
    const answer: ChatMessage = { ...reply, id: newId(), role: "assistant", createdAt };
    setMessages(current => {
      const updated = current.map(item => item.id !== userMessage.id ? item :
        { ...userMessage, createdAt, status: failed ? "failed" as const : undefined });
      return reply.text ? [...updated, answer] : updated;
    });
    setLoading(false);
  }

  function showContact() {
    setContactError("");
    setOverlay("contact");
  }

  async function saveContact(form: HTMLFormElement) {
    if (!sessionId || active.current) return;
    const values = new FormData(form);
    const controller = new AbortController();
    active.current = controller;
    setContactError("");
    setLoading(true);
    try {
      const response = await fetch("/api/shop-assistant/contact", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ sessionId, contact: { name: values.get("name"), phone: values.get("phone") } }),
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setContactError(result.error || "Revisa tus datos.");
        return;
      }
      const createdAt = result.createdAt || new Date().toISOString();
      setChatCode(result.chatCode);
      setMessages(current => [...current,
        { id: newId(), role: "user", createdAt, text: result.userMessage, meta: { intent: "web-contact" } },
        ...(result.text ? [{ id: newId(), role: "assistant" as const, createdAt, text: result.text, meta: { intent: "web-contact" } }] : []),
      ]);
      setOverlay(null);
    } catch {
      if (!controller.signal.aborted) setContactError("No pudimos guardar los datos. Revisa tu conexión.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  function reset() {
    active.current?.abort();
    active.current = null;
    const next = webSession(newId, null, true);
    window.history.replaceState(null, "", "/asistente");
    setStartedAt(new Date().toISOString());
    setOverlay(null);
    setSessionId(next);
    setChatCode("");
    setMessages([]);
    setLoading(false);
    setNote("");
    setDelivery("pickup");
    setShared(false);
  }

  const promptButtons = (
    <div className={styles.prompts}>
      {webPrompts.map((prompt, index) => {
        const Icon = promptIcons[index];
        return (
          <button key={prompt} type="button" disabled={busy} onClick={() => {
            if (index === 0) openCatalog();
            else setOverlay(null);
            void send(prompt);
          }}>
            <Icon size={19} /> {prompt}
          </button>
        );
      })}
    </div>
  );

  const order = (
    <section className={styles.order} aria-label="Pedido editable">
      <h2><ShoppingCart size={21} /> Mi pedido</h2>
      {!items.length ? (
        <div className={styles.empty}>
          <Package size={36} />
          <strong>Tu pedido está vacío</strong>
          <button type="button" onClick={openCatalog}><BookOpen size={18} /> Comprar por categoría</button>
        </div>
      ) : <>
        {items.map(item => (
          <article key={item.key} className={styles.line}>
            <div>
              <strong>{item.name}</strong>
              <button type="button" onClick={() => removeItem(item.key)} aria-label={`Quitar ${item.name}`}><Trash2 size={19} /></button>
            </div>
            <small>{money(linePrice(item), currencySymbol)} c/u</small>
            <div>
              <div className={styles.stepper}>
                <button type="button" disabled={item.quantity === 1} onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label="Reducir cantidad"><Minus size={17} /></button>
                <b>{item.quantity}</b>
                <button type="button" disabled={item.quantity >= (item.mode === "box" && item.unitsPerBox ? Math.floor(item.stockUnits / item.unitsPerBox) : item.stockUnits)}
                  onClick={() => setQuantity(item.key, item.quantity + 1)} aria-label="Aumentar cantidad"><Plus size={17} /></button>
              </div>
              <strong>{money(linePrice(item) * item.quantity, currencySymbol)}</strong>
            </div>
          </article>
        ))}
        <fieldset className={styles.delivery}>
          <legend>Entrega</legend>
          <label><input type="radio" name="delivery" checked={delivery === "pickup"} onChange={() => setDelivery("pickup")} /> Recojo en tienda <b>Gratis</b></label>
          <label><input type="radio" name="delivery" checked={delivery === "delivery"} onChange={() => setDelivery("delivery")} /> Envío a domicilio <b>{money(10, currencySymbol)}</b></label>
        </fieldset>
        <label className={styles.note}>Nota para el pedido
          <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="Ej.: entregar por la tarde" maxLength={300} rows={2} />
        </label>
        <div className={styles.total}>Total estimado <strong>{grandTotal}</strong></div>
        <small>Se confirman el stock y el costo de envío antes del pago.</small>
        <button type="button" className={styles.share} onClick={() => setShared(true)}><SendHorizontal size={19} /> Preparar resumen para WhatsApp</button>
        {shared && <div className={styles.shared} role="status">
          <strong><Check size={17} /> Resumen preparado</strong>
          <p>{items.map(item => `${item.quantity} × ${item.name}`).join(" · ")} · {delivery === "delivery" ? "Envío por confirmar" : "Recojo en tienda"} · Total {grandTotal}{note && ` · Nota: ${note}`}</p>
          <small>El resumen aún no se ha enviado a WhatsApp.</small>
        </div>}
      </>}
    </section>
  );

  const hasContact = messages.some(item => item.meta?.intent === "web-contact");
  const contactButton = (
    <button className={styles.contactButton} type="button" onClick={showContact} disabled={busy}>
      <UserRound size={17} /> {hasContact ? "Actualizar mis datos" : "Compartir mis datos"} <small>Opcional</small>
    </button>
  );
  function closeOverlay() { if (overlay !== "contact" || !loading) setOverlay(null); }

  return (
    <main className={styles.page} ref={page}>
      <section className={styles.chat} aria-label="Conversación con el asistente">
        <header className={styles.topbar}>
          <Link href="/" className={styles.back} aria-label="Volver a la tienda"><ArrowLeft size={24} /></Link>
          <button className={styles.brand} type="button" aria-label={businessName + " · Abrir catálogo"} onClick={openCatalog}>
            <span className={styles.avatar} />
            <span className={styles.identity}>
              <strong>{businessName}</strong>
              <span role="status">{label || (loading ? "escribiendo…" : chatCode ? "Chat " + chatCode : "Asistente virtual")}</span>
            </span>
          </button>
          <button type="button" className={styles.cart} onClick={() => setOverlay("order")} aria-label={`Mi pedido, ${count} ${count === 1 ? "unidad" : "unidades"}`}>
            <ShoppingCart size={23} />
            {count > 0 && <b>{count}</b>}
          </button>
          <button type="button" onClick={() => setOverlay("menu")} aria-label="Más opciones"><EllipsisVertical size={24} /></button>
        </header>

        <div className={styles.chatBody} ref={chatBody} role="log" aria-label="Mensajes">
          {startedAt && <>
            <div className={styles.day}>{dayLabel(new Date(startedAt))}</div>
            <Bubble message={{ id: "welcome", role: "assistant", createdAt: startedAt,
              text: "¡Hola! 👋 Soy Super Bot, tu asistente de compras. ¿Qué estás buscando hoy?" }} />
            {!messages.length && <>{promptButtons}{contactButton}</>}
          </>}
          {timeline.map((message, i) => (
            <Fragment key={message.id}>
              {new Date(message.createdAt).toDateString() !== new Date(timeline[i - 1]?.createdAt || startedAt).toDateString()
                && <div className={styles.day}>{dayLabel(new Date(message.createdAt))}</div>}
              <Bubble message={message} />
              {message.meta?.intent === "web-contact" && i === timeline.length - 1 && !label && promptButtons}
              {message.role === "assistant" && message.quickActions?.some(action => action.href.startsWith("https://")) && (
                <div className={styles.prompts}>
                  {message.meta?.intent === "web-catalog" && <button type="button" onClick={openCatalog}>
                    <ShoppingCart size={18} /> Comprar por categoría
                  </button>}
                  {message.quickActions.filter(action => action.href.startsWith("https://")).map(action => (
                    <a key={action.href} href={action.href} target="_blank" rel="noreferrer">
                      <ArrowUpRight size={19} /> {action.label}
                    </a>
                  ))}
                </div>
              )}
              {message.role === "assistant" && message.products?.length ? (
                <ProductCarousel products={message.products} currencySymbol={currencySymbol} onPreview={setOverlay} />
              ) : null}
              {(message.meta?.intent === "web-advisor" || message.meta?.intent === "human-assistance") && !hasContact && contactButton}
            </Fragment>
          ))}
          {busy && !label && <div className={styles.thinking} role="status" aria-label={loading ? "Consultando catálogo" : "Cargando conversación"}><i /><i /><i /></div>}
        </div>

        {count > 0 && <button type="button" className={styles.orderBar} onClick={() => setOverlay("order")}>
          <ShoppingCart size={18} /> Ver pedido ({count}) <b>{grandTotal}</b><ChevronRight size={19} />
        </button>}
        <Composer key={sessionId} send={send} busy={busy} showPrompts={label ? undefined : () => setOverlay("prompts")} />
      </section>

      <aside className={styles.sidebar}>{overlay !== "order" && order}</aside>

      <AssistantCatalog key={sessionId} open={overlay === "catalog"} close={closeOverlay} symbol={currencySymbol}
        newReply={lastAgent !== lastReadAgent}
        finish={() => { setShared(false); setOverlay("order"); }} />

      {overlay === "menu" && <Modal title="Más opciones" variant="menu" close={closeOverlay}>
        <button type="button" onClick={openCatalog}><BookOpen size={19} /> Comprar por categoría</button>
        <button type="button" onClick={showContact} disabled={busy}><UserRound size={19} /> Mis datos de contacto</button>
        <button type="button" onClick={reset} disabled={!sessionId}><RotateCcw size={19} /> Nueva consulta</button>
        <Link href="/"><Store size={19} /> Ir a la tienda</Link>
      </Modal>}
      {overlay === "contact" && <Modal title="Mis datos de contacto" variant="sheet" close={closeOverlay}>
        <h2><UserRound size={22} /> Mis datos de contacto</h2>
        <form className={styles.contactForm} onSubmit={event => { event.preventDefault(); void saveContact(event.currentTarget); }}>
          <p>El equipo de la tienda usará estos datos para reconocer tu chat y atender tu consulta. Puedes seguir comprando sin compartirlos.</p>
          <label>Nombre o apodo
            <input name="name" autoComplete="given-name" required minLength={2} maxLength={80} placeholder="Tu nombre" />
          </label>
          <label>Celular o WhatsApp (opcional)
            <input name="phone" type="tel" autoComplete="tel" maxLength={30} placeholder="Ej. 987 654 321" />
          </label>
          {hasContact && <p>Estos datos reemplazarán los anteriores. Si dejas el celular vacío, se quitará de tu ficha.</p>}
          {contactError && <p role="alert">{contactError}</p>}
          <button type="submit" disabled={busy}>{loading ? "Guardando…" : hasContact ? "Actualizar mis datos" : "Compartir con la tienda"}</button>
          <button type="button" disabled={busy} onClick={closeOverlay}>Volver al chat</button>
        </form>
      </Modal>}
      {overlay === "order" && <Modal title="Mi pedido" variant="sheet" close={closeOverlay}>{order}</Modal>}
      {overlay === "prompts" && !label && <Modal title="Consultas rápidas" variant="sheet" close={closeOverlay}>
        <h2>Consultas rápidas</h2>
        {promptButtons}
      </Modal>}
      {overlay && typeof overlay === "object" && overlay.imageUrl && (
        <Modal title={`Imagen de ${overlay.name}`} variant="preview" close={closeOverlay}>
          <div className={styles.zoom}>
            <Image unoptimized fill src={overlay.imageUrl} alt={overlay.imageAlt || overlay.name} />
          </div>
          <strong>{getPublicProductName(overlay.name)}</strong>
        </Modal>
      )}
    </main>
  );
}
