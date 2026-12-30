import { memo, useState } from "react";
import { useSwipeReply } from "@/components/use-swipe-reply";
import { useChatPhoto } from "@/components/use-chat-photo";
import {inboxCase} from "@/lib/after-sales-card";
import {AfterSalesCard} from "./AfterSalesCard";
import { VoicePlayer } from "./VoicePlayer";
import { ChatThumbnail } from "./SocialImageAttachment";
import { chatAuthor } from "@/lib/message-author";
import { MessageAuthor } from "./MessageAuthor";
import { DeliveryReceipt } from "./DeliveryReceipt";
import { Expand, X, ChevronDown, Reply } from "lucide-react";
import { EditOrderQuoteButton } from "./EditOrderQuoteButton";
import { readMessageReply } from "@/lib/message-reply";
import type { ChatMessage } from "@/types/messages";
import { DocumentAttachment } from "./DocumentAttachment";
import { quoteDocumentId } from "@/lib/quote-document";

import { WebProducts } from "./WebProducts";
import { storedWebOrder } from "@/lib/web-order";
import { WebOrderReceipt } from "@/components/catalog/web-order-receipt";
import { CoachButton, type CoachingContext } from "./InboxBotActions";
interface Props { message: ChatMessage; teach?: CoachingContext; onRetry?: (message: ChatMessage) => void; webReply?: boolean; onReply?: (message: ChatMessage) => void; onEditQuote?: (receiptId: string) => void; }

export function getMediaSource(message: ChatMessage) {
  const payment = message.metadata && typeof message.metadata === "object" && !Array.isArray(message.metadata) &&
    message.metadata.paymentSheet;
  if (payment && message.messageType === "IMAGE" && message.senderType === "BOT" &&
      (message.id.startsWith("astra-payment-") || message.id.startsWith("waout:"))) {
    return `/api/admin/messages/${encodeURIComponent(message.id)}/media`;
  }
  return message.mediaUrl && (() => {
    try {
      const provider = message.metadata && typeof message.metadata === "object" && !Array.isArray(message.metadata)
        ? (message.metadata as Record<string, unknown>).provider
        : null;
      return (provider === "ycloud" && !quoteDocumentId(message.mediaUrl) && !message.mediaUrl.startsWith("/uploads/documents/"))
        ? `/api/admin/messages/${encodeURIComponent(message.id)}/media`
        : message.mediaUrl;
    }
    catch { return message.mediaUrl; }
  })();
}

function MediaAttachment({ message, onOpen }: { message: ChatMessage; onOpen: () => void }) {
  const src = getMediaSource(message);
  const label = message.messageType === "VIDEO" ? "Video" : message.messageType === "AUDIO" ? "Audio" : "Documento";
  if (!src) return <span className="message-media-unavailable">{label} recibido. Archivo no disponible.</span>;
  if (message.messageType === "VIDEO") return <div className="message-media-attachment"><video controls preload="none" src={src}>Tu navegador no permite reproducir este video.</video><button className="message-media-open" onClick={onOpen} type="button"><Expand size={14} /> Ver video</button>{message.content && !/^video recibido$/i.test(message.content.trim()) ? <span>{message.content}</span> : null}</div>;
  if (message.messageType === "AUDIO") return <VoicePlayer key={src} src={src}/>;
  return <DocumentAttachment key={src} src={src} originalUrl={message.mediaUrl || src} caption={message.content} metadata={message.metadata} />;
}

function ExpandedImage({ url, alt }: { url: string; alt: string }) {
  const { source, onError } = useChatPhoto(url);
  if (!source) return <p role="status">No se pudo cargar esta imagen.</p>;
  // Protected attachments require the signed-in browser to fetch the original.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={alt} src={source} onError={onError} />;
}

const messageTime = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", hour12: true });

export const MessageBubble = memo(function MessageBubble({ message, onRetry, onReply, teach, webReply, onEditQuote }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const reply = readMessageReply(message.metadata);
  const wamid = message.metadata && typeof message.metadata === "object" && "wamid" in message.metadata
    ? message.metadata.wamid : undefined;
  const canReply = onReply && message.direction === "INBOUND" && message.senderType === "CUSTOMER" &&
    message.status !== "deleted" && message.status !== "failed" &&
    (webReply || message.externalMessageId?.startsWith("tg:") || message.externalMessageId?.startsWith("wamid.") ||
      (typeof wamid === "string" && wamid.startsWith("wamid.")));
  function respond() {
    setMenuOpen(false);
    onReply?.(message);
  }
  const swipe = useSwipeReply(canReply ? respond : undefined);
  const showMenu = canReply && !webReply;
  const [isMediaOpen, setIsMediaOpen] = useState(false);
  const isCustomer = message.senderType === "CUSTOMER";
  const afterSales=message.status!=="deleted" && inboxCase(message);
  const order = isCustomer && message.direction==="INBOUND" && message.externalMessageId?.startsWith("shop:") ? storedWebOrder(message.metadata) : undefined;
  const isBot = message.senderType === "BOT";
  const isAgent = message.senderType === "AGENT";
  const isSending = message.status === "sending" || message.status === "pending";
  const isFailed = message.status === "failed";
  const failureReason = isFailed && message.metadata && typeof message.metadata === "object" && !Array.isArray(message.metadata) ? String((message.metadata as Record<string, unknown>).error || "No se pudo enviar el mensaje.") : null;
  const payment = isBot && message.id.startsWith("astra-payment-") && message.status !== "deleted"
    ? message.metadata as { paymentSheet?: string; paymentCardName?: string; paymentFilename?: string } | null : null;
  const mediaSource = getMediaSource(message);
  const thumbnail = message.direction === "OUTBOUND" && mediaSource?.startsWith("/uploads/documents/") &&
    !message.id.startsWith("m-new-") && message.metadata && typeof message.metadata === "object" &&
    !Array.isArray(message.metadata) && message.metadata.provider === "ycloud"
    ? `/api/admin/messages/${encodeURIComponent(message.id)}/media` : mediaSource;
  const bubbleClass = isAgent ? "message-agent" : isBot ? "message-bot" : "message-customer";
  const author = chatAuthor(message.senderType, message.metadata);
  const dateObj = new Date(message.createdAt);
  const timeStr = Number.isFinite(dateObj.getTime()) ? messageTime.format(dateObj) : "";
  const isTextLike = ["TEXT", "UNKNOWN", "CONTACT", "LOCATION"].includes(message.messageType);

  return <div {...swipe.handlers} className={`message-bubble ${bubbleClass} ${swipe.className} ${isFailed ? "message-failed" : ""}`} onClick={(event) => {
    if (showMenu && !(event.target as HTMLElement).closest("button, a, audio, video, [role=dialog]")) setMenuOpen(!menuOpen);
  }}>
    {swipe.indicator}
    {showMenu ? <div className="message-reply-actions" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false); }} onKeyDown={(event) => { if (event.key === "Escape") setMenuOpen(false); }}>
      <button type="button" className="message-options-toggle" aria-label="Opciones del mensaje" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><ChevronDown size={16} /></button>
      {menuOpen ? <button className="message-reply-option" type="button" onClick={respond}><Reply size={16} /> Responder</button> : null}
    </div> : null}
    {isCustomer ? <div className="message-sender">Cliente
      {webReply && canReply && <button type="button" className="message-reply-button" onClick={respond}>
        <Reply size={15} aria-hidden="true" /> Responder
      </button>}
    </div> : (
      <MessageAuthor name={author} pending={isSending || isFailed || ["queued", "cancelled", "uncertain"].includes(message.status || "")} />
    )}
    {reply ? <div className="message-quoted-reply"><strong>{reply.senderType === "CUSTOMER" ? "Cliente" : reply.senderType === "BOT" ? "Superbot" : "Asesor"}</strong><span>{reply.content}</span></div> : null}
    <div className="message-content">
      {afterSales?<AfterSalesCard data={afterSales} name={message.caseProduct}/>:order ? <>
        {!message.externalMessageId?.startsWith("shop:order-") && <span>{message.content}</span>}
        {message.orderLabel && <strong style={{display:"block"}}>{message.orderLabel}</strong>}
        <EditOrderQuoteButton message={message} orderNumber={order.number} onEditQuote={onEditQuote} />
        <WebOrderReceipt order={order} />
      </> : isTextLike ? <span>{message.content}</span> : null}
      {isBot && message.externalMessageId?.startsWith("shop:") && <WebProducts metadata={message.metadata} />}
      {payment?.paymentSheet && <strong>QR · {payment.paymentCardName || "Yape, Plin y cuentas"} · {payment.paymentFilename || "QR-cuentas.jpg"}</strong>}
      {message.messageType === "IMAGE" && thumbnail ? <div className="message-media-attachment"><button data-reply-image aria-label="Ampliar imagen" className="message-image-preview" onClick={() => setIsMediaOpen(true)} type="button"><ChatThumbnail key={thumbnail} url={thumbnail} alt={message.content || "Imagen enviada"} recent /><span aria-hidden="true"><Expand size={16} /></span></button>{message.content ? <span>{message.content}</span> : null}</div> : null}
      {message.messageType === "IMAGE" && !mediaSource ? isBot && (message.id.startsWith("astra-payment-") ||
        (message.id.startsWith("waout:") && !!message.metadata && (message.metadata as {paymentSheet?:boolean}).paymentSheet))
        ? <span>Ficha oficial de pago enviada por Superbot · {message.content}</span>
        : <span className="message-media-unavailable">Imagen sin URL disponible</span> : null}
      {["VIDEO", "AUDIO", "DOCUMENT"].includes(message.messageType) ? <MediaAttachment message={message} onOpen={() => setIsMediaOpen(true)} /> : null}
    </div>
    <span className="message-time">{timeStr}{message.direction === "OUTBOUND" && <DeliveryReceipt status={message.status} />}</span>
    {teach && <CoachButton context={teach} />}
    {(isAgent || isBot) && message.status === "accepted" ? <span className="message-delivery-status">Aceptado; entrega no confirmada.</span> : null}
    {message.status === "queued" ? <span className="message-sending-status">En cola; todavía no enviado.</span> : null}
    {message.status === "cancelled" ? <span className="message-delivery-status">Cancelado; no se envió.</span> : null}
    {message.status === "uncertain" ? <span className="message-failure-status">Entrega sin confirmar. Revisa la conversación antes de volver a enviar.</span> : null}
    {message.status === "deleted" ? <span className="message-delivery-status">Mensaje eliminado.</span> : null}
    {isSending ? <span className="message-sending-status">Enviando...</span> : null}
    {isFailed ? <span className="message-failure-status">{failureReason}</span> : null}
    {isFailed && onRetry ? <button className="message-retry" onClick={() => onRetry(message)} type="button">Reintentar</button> : null}
    {isMediaOpen && mediaSource && <div aria-label="Vista ampliada del archivo" aria-modal="true" className="message-media-modal" onClick={() => setIsMediaOpen(false)} role="dialog">
      <div className="message-media-modal-content" onClick={(event) => event.stopPropagation()}>
        <button aria-label="Cerrar vista ampliada" className="message-media-close" onClick={() => setIsMediaOpen(false)} type="button"><X size={20} /></button>
        {message.messageType === "IMAGE" && <ExpandedImage url={mediaSource} alt={message.content || "Imagen enviada"} />}
        {message.messageType === "VIDEO" && <video autoPlay controls src={mediaSource}>Tu navegador no permite reproducir este video.</video>}
        {message.messageType === "AUDIO" && <audio autoPlay controls src={mediaSource}>Tu navegador no permite reproducir este audio.</audio>}
        {message.messageType === "DOCUMENT" && <a href={mediaSource} rel="noreferrer" target="_blank">Abrir documento en otra pestaña</a>}
      </div>
    </div>}
  </div>;
});
