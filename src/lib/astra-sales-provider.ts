import {deliveryFailure} from "./ycloud-events";
import { salesPhotoFile } from "./astra-sales-photos";
import type { ProductPhoto } from "./astra-product-delivery";
import { randomUUID } from "node:crypto";
import { socialAttachmentKind, socialConversation, socialRequest, type SocialMessage } from "./social-inbox";
import { socialConversationHistory } from "./social-inbox-history";
import { saveSocialAuthor } from "./social-message-authors";
import { uploadVerifiedFile, type CatalogUpload } from "./astra-catalog-upload";
import { lockWhatsApp, nextStatus, phone, record } from "./ycloud-events";
import { paymentJPEG } from "./astra-payment-sheet";
import { prisma } from "./prisma";
import { whatsappBotPaused } from "./ycloud-usage";
import type { DirectChannel } from "./astra-chat-cart";
import type { Incoming, ProofPart } from "./astra-collection";

export type Destination = { channel: DirectChannel; conversationId: string };
export type Thread = Destination & {
  commercial?: import("./astra-commercial-memory").Commercial;
  quantityFor?: import("./astra-quantity-context").QuantityTarget;
  previousOptionKey?: string;
  lastId: string;
  lastCustomer?: Date;
  canNotify: boolean;
  enabled: boolean;
  name: string;
  address: string;
  inboxId: string;
  hadAgent: boolean;
  incoming: Incoming[];
  previousId: string;
  previousText: string;
  previousRequest?: string;
  previousAt?: Date;
  previousBot: boolean;
};
export const salesKey = (channel: DirectChannel) => channel + "_VENTAS";
const recent = (date: Date) => Date.now() - +date < 86400000 && +date <= Date.now() + 30000;
export async function readSalesThread({ channel, conversationId }: Destination): Promise<Thread | undefined> {
  const incoming: Incoming[] = [];
  if (channel === "MESSENGER") {
    const [{ conversation: c, inbox }, page] = await Promise.all([
      socialConversation(conversationId, "messenger"),
      socialConversationHistory("messenger", conversationId, null, true),
    ]);
    if (c.id !== conversationId || inbox.channel !== "messenger" || !inbox.inboxId || c.archivedAt) return;
    const rows = page.data
      .filter((m) => m.contactInboxId === inbox.id && !m.systemEvent && !m.deletedAt && !m.sendError)
      .sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          b.id.localeCompare(a.id, "en", { numeric: true }),
      );
    const prev = rows.find((m) => m.messageType === "outgoing");
    const before=prev && rows[rows.indexOf(prev)+1];
    for (const m of rows) {
      if (m.messageType !== "incoming" || !recent(new Date(m.createdAt))) break;
      const files: ProofPart[] = [];
      for (const f of m.attachments || []) {
        if (!f.id) continue;
        if (socialAttachmentKind(f) === "image") files.push({ attachmentId: f.id, kind: "IMAGE" });
        else if (f.mimeType === "application/pdf" || /\.pdf$/i.test(f.name || ""))
          files.push({ attachmentId: f.id, kind: "PDF" });
      }
      incoming.push({
        channel,
        conversationId,
        messageId: m.id,
        text: m.text?.trim() || "",
        receivedAt: new Date(m.createdAt),
        files,
      });
    }
    return {
      channel,
      conversationId,
      lastId: rows[0]?.id || "",
      lastCustomer: inbox.lastIncomingMessageAt ? new Date(inbox.lastIncomingMessageAt) : undefined,
      canNotify: c.botEnabled && page.botEnabled && !c.assignedUserId,
      enabled:
        c.botEnabled &&
        page.botEnabled &&
        !c.assignedUserId &&
        !!inbox.lastIncomingMessageAt &&
        recent(new Date(inbox.lastIncomingMessageAt)),
      inboxId: inbox.inboxId,
      address: "",
      name: c.contact?.fullName || c.contact?.firstName || "Cliente de Messenger",
      incoming,
      previousId: prev?.id ?? "",
      previousBot: prev?.authorName === "Astra",
      previousText: prev?.text || "",
      previousRequest:before?.messageType==="incoming" && !before.attachments?.length && Date.now()-Date.parse(before.createdAt)<900000 ? before.text?.trim():undefined,
      previousAt: prev ? new Date(prev.createdAt) : undefined,
      hadAgent: rows.some(
        (m) => m.messageType === "outgoing" && m.authorName !== "Astra" && recent(new Date(m.createdAt)),
      ),
    };
  }
  const chat = await prisma.conversation.findFirst({
    where: { id: conversationId, channel: "WHATSAPP" },
    include: { contact: true, messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 25 } },
  });
  const address = chat?.contact.externalId;
  if (!chat || !address || (!phone(address) && !/^[A-Z]{2}\.(?:ENT\.)?[\w-]{1,105}$/.test(address))) return;
  const prev = chat.messages.find((m) => m.direction === "OUTBOUND");
  const before=prev && chat.messages[chat.messages.indexOf(prev)+1];
  for (const m of chat.messages) {
    if (
      m.senderType !== "CUSTOMER" ||
      m.direction !== "INBOUND" ||
      m.status === "deleted" ||
      m.status === "failed" ||
      !recent(m.createdAt)
    )
      break;
    const kind =
      m.messageType === "IMAGE" && m.content !== "Sticker"
        ? "IMAGE"
        : m.messageType === "DOCUMENT" && /\.pdf$/i.test(String(record(m.metadata).fileName))
          ? "PDF"
          : undefined;
    incoming.push({
      channel,
      conversationId,
      messageId: m.id,
      text: m.content,
      receivedAt: m.createdAt,
      files: kind && m.mediaUrl ? [{ kind, attachmentId: "" }] : [],
    });
  }
  return {
    channel,
    conversationId,
    lastId: chat.messages[0]?.id || "",
    lastCustomer: chat.messages.find((m) => m.senderType === "CUSTOMER")?.createdAt,
    canNotify: chat.botEnabled && !chat.assignedUserId,
    name: chat.contact.name || "Cliente de WhatsApp",
    address,
    inboxId: "",
    enabled: chat.botEnabled && !chat.assignedUserId && chat.status === "REQUIERE_ASESOR",
    incoming,
    hadAgent: chat.messages.some((m) => m.senderType === "AGENT" && recent(m.createdAt)),
    previousId: prev?.id || "",
    previousText: prev?.content || "",
    previousRequest:before?.senderType==="CUSTOMER" && before.messageType==="TEXT" && !["deleted","failed"].includes(before.status||"") && Date.now()- +before.createdAt<900000 ? before.content.trim():undefined,
    previousAt: prev?.createdAt,
    previousBot: prev?.senderType === "BOT",
  };
}

type Upload = { wa?: string; messenger?: CatalogUpload; products?: ProductPhoto[] };
function waSettings() {
  const from = phone(process.env.YCLOUD_WHATSAPP_FROM),
    key = process.env.YCLOUD_API_KEY?.trim();
  if (!from || !key) throw Error("Canal no disponible");
  return { from, key };
}
export async function uploadSheet(channel: DirectChannel, http = fetch): Promise<Upload> {
  const data = await paymentJPEG();
  if (!data) throw Error("No hay ficha validada");
  const file = new File([new Uint8Array(data)], "Importaciones-Super.jpg", { type: "image/jpeg" });
  return uploadImage(channel, file, http);
}
export async function uploadProductPhotos(
  channel: DirectChannel,
  products: ProductPhoto[],
  http = fetch,
): Promise<Upload> {
  const file = await salesPhotoFile(products);
  return { ...(await uploadImage(channel, file, http)), products };
}
async function uploadImage(channel: DirectChannel, file: File, http: typeof fetch): Promise<Upload> {
  if (channel === "MESSENGER") return { messenger: await uploadVerifiedFile(file) };
  const { from, key } = waSettings();
  const body = new FormData();
  body.set("file", file);
  const res = await http("https://api.ycloud.com/v2/whatsapp/media/" + encodeURIComponent(from) + "/upload", {
    method: "POST",
    headers: { "X-API-Key": key },
    body,
    signal: AbortSignal.timeout(18000),
    redirect: "error",
  });
  const { id } = record(await res.json());
  if (!res.ok || typeof id !== "string" || !/^[\w-]{1,180}$/.test(id)) throw Error("Adjunto no verificado");
  return { wa: id };
}
export async function sendSalesAnswer(
  thread: Thread,
  text: string,
  key: string,
  attachment?: Upload,
  http = fetch,
  staffQuote?: { assignedUserId: string | null; paidOrder?: string },
) {
  const { conversationId, incoming, address } = thread;
  const notification = key.startsWith("shop-status-");
  const continuation = thread.previousOptionKey;
  if (continuation && !staffQuote?.paidOrder && (notification || staffQuote || thread.previousId !== thread.lastId ||
    !thread.canNotify || thread.incoming.length || (attachment && !attachment.products))) return;
  if (attachment?.products && (notification || staffQuote || !attachment.products.length)) return;
  // Human-owned chats allow only a freight sheet or the recorded payment notification.
  if (staffQuote?.paidOrder) {
    if (!staffQuote.assignedUserId || key !== "shop-status-paid-"+staffQuote.paidOrder || attachment) return;
  } else if (staffQuote && (!key.startsWith("shop-status-quote-") || !attachment)) return;
  const owner = staffQuote
    ? { assignedUserId: staffQuote.assignedUserId }
    : { assignedUserId: null, botEnabled: true };
  if (
    (!text && !attachment?.products?.length) ||
    text.length > 1000 ||
    !thread.lastCustomer ||
    !recent(thread.lastCustomer) ||
    (notification ? !staffQuote && !thread.canNotify : !continuation && !incoming[0])
  )
    return;
  if (thread.channel === "MESSENGER") {
    if (attachment && !attachment.messenger) return;
    const reply = await socialRequest<SocialMessage>(
      "/conversations/" + conversationId + "/messages",
      { inboxId: thread.inboxId, ...(text ? { text } : {}), ...(attachment ? { mediaFile: attachment.messenger } : {}) },
      key,
    );
    if (!reply?.id || reply.sendError) return;
    await saveSocialAuthor("messenger", conversationId, reply.id, "Astra");
    return reply.id;
  }
  if (attachment && !attachment.wa) return;
  const { from, key: apiKey } = waSettings();
  const id = "waout:" + randomUUID();
  const reserved = await prisma.$transaction(async (tx) => {
    if (!staffQuote) {
      // Bot reservations on every chat share the sender's monthly budget.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"whatsapp-budget:" + from}, 0))`;
      if (await whatsappBotPaused(tx, from)) return false;
    }
    await lockWhatsApp(tx, address);
    const c = await tx.conversation.findFirst({
      where: {
        id: conversationId,
        channel: "WHATSAPP",
        ...owner,
        ...(!notification ? { status: continuation ? "ESPERANDO_CLIENTE" as const : "REQUIERE_ASESOR" as const } : {}),
        contact: { externalId: address },
      },
      include: { messages: { take: 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }] } },
    });
    const last = c?.messages[0];
    if (!last || last.id !== thread.lastId) return false;
    if (continuation && !staffQuote?.paidOrder) {
      if (last.senderType !== "BOT" || record(last.metadata).checkout !== continuation ||
        !["accepted","sent","delivered","read"].includes(last.status || "")) return false;
    } else if (!notification && last.senderType !== "CUSTOMER") return false;
    const changed = await tx.conversation.updateMany({
      where: { id: conversationId, ...owner },
      data: { lastMessageAt: new Date() },
    });
    if (!changed.count) return false;
    await tx.chatMessage.create({
      data: {
        id,
        conversationId,
        content: text,
        direction: "OUTBOUND",
        senderType: "BOT",
        status: "pending",
        messageType: attachment ? "IMAGE" : "TEXT",
        ...(attachment?.products ? { mediaUrl: attachment.products[0].url } : {}),
        metadata: {
          provider: "ycloud",
          astra: true,
          author: "Astra",
          checkout: key,
          ...(thread.commercial ? {commercial:thread.commercial} : {}),
          ...(thread.quantityFor ? { quantityFor: thread.quantityFor } : {}),
          paymentSheet: !!attachment && !attachment.products,
          ...(attachment?.products
            ? { productPhotos: attachment.products.map(({ code, url }) => ({ code, url })) }
            : {}),
        },
      },
    });
    return true;
  });
  if (!reserved) return;
  let httpStatus=0;
  let status = "uncertain",
    data: Record<string, unknown> = {};
  try {
    const response = await http("https://api.ycloud.com/v2/whatsapp/messages/sendDirectly", {
      method: "POST",
      headers: { "X-API-Key": apiKey, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      redirect: "error",
      body: JSON.stringify({
        from,
        ...(phone(address) ? { to: phone(address) } : { recipient: address }),
        externalId: id,
        ...(attachment
          ? { type: "image", image: { id: attachment.wa, ...(text ? { caption: text } : {}) } }
          : { type: "text", text: { body: text } }),
      }),
    });
    data = record(await response.json().catch(() => null));
    httpStatus=response.status;
    if (response.ok && (data.id || data.wamid))
      status = ["sent", "failed", "delivered", "read"].includes(String(data.status))
        ? String(data.status)
        : "accepted";
    else if (response.status >= 400 && response.status < 500 && response.status !== 408) status = "failed";
  } catch {
    /* an ambiguous provider response is never retried */
  }
  return prisma.$transaction(async (tx) => {
    await lockWhatsApp(tx, address);
    const msg = await tx.chatMessage.findUniqueOrThrow({ where: { id } });
    const external = String(data.wamid || data.id || "");
    const saved = await tx.chatMessage.update({
      where: { id },
      data: {
        status: nextStatus(msg.status, status),
        ...(!msg.externalMessageId && external && external.length <= 120
          ? { externalMessageId: external }
          : {}),
        metadata: {
          provider: "ycloud",
          author: "Astra",
          checkout: key,
          astra: true,
          ...(thread.commercial ? {commercial:thread.commercial} : {}),
          ...(thread.quantityFor ? { quantityFor: thread.quantityFor } : {}),
          paymentSheet: !!attachment && !attachment.products,
          ...(attachment?.products
            ? { productPhotos: attachment.products.map(({ code, url }) => ({ code, url })) }
            : {}),
          providerId: String(data.id || record(msg.metadata).providerId || ""),
          ...(status==="failed"?deliveryFailure(httpStatus,data):{}),
          wamid: String(data.wamid || record(msg.metadata).wamid || ""),
        },
      },
    });
    if (!["accepted", "sent", "delivered", "read"].includes(saved.status || "")) return;
    if (!notification)
      await tx.conversation.updateMany({
        where: {
          id: conversationId,
          botEnabled: true,
          assignedUserId: null,
          lastMessageAt: { lte: msg.createdAt },
        },
        data: { status: "ESPERANDO_CLIENTE", unreadCount: 0 },
      });
    return id;
  });
}
