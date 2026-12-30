import { recognizedMethod } from "./payment-evidence";
import { readMessageReply, storeMessageReply } from "./message-reply";
import { webCatalogMessages } from "./web-catalog";
import { savedGalleryFilter } from "./astra-catalog-search";
import {readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";
export const webAssetDir=join(/* turbopackIgnore: true */ homedir(),".local","state","importadora-astra","owner-attachments");
export const webAssetPrefix="/asistente/prueba-astra/recursos?file=";
export async function getWebAsset(url:string){
  if(!url.startsWith(webAssetPrefix))return;
  const key=url.slice(webAssetPrefix.length);
  if(!/^[a-f0-9-]{36}$/.test(key))return;
  try{
    const meta=JSON.parse(await readFile(join(webAssetDir,key+".json"),"utf8"));
    return {
      ...z.object({
        name: z.string(), mime: z.string(), chat: z.string(), ownerId: z.string().optional(),
        type: z.enum(["IMAGE", "VIDEO", "AUDIO", "DOCUMENT"]),
      }).parse(meta),
      key,
    };
  }catch{return;}
}
import type { Conversation, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { sheetPrefix } from "./astra-payment-sheet";
import { storedWebOrder } from "./web-order";
import { activeWebContact, webIdentity, webContactLogId } from "./web-inbox";
import { quoteDocumentId } from "./quote-document";
import { deskPrefix, documentFields, quoteForChat } from "./erp-quote-document";
import { ConversationAssignmentError } from "./conversation-assignment";
import { MessageTransportError } from "./message-transport-error";
import { catalogPhotoCode, catalogPhotoUrls, getTelegramProductImageUrl, getVerifiedLocalProductImageFileName } from "./telegram-product-image";

type Control = Pick<Conversation, "botEnabled" | "assignedUserId" | "status">;

export function webMode(state: Control | null) {
  if (state?.assignedUserId) return "advisor";
  return state?.botEnabled && state.status === "ESPERANDO_CLIENTE" ? "bot" : "waiting";
}

const runtime = globalThis as typeof globalThis & { webChatListeners?: Map<string, Set<() => void>> };
const listeners = runtime.webChatListeners ??= new Map<string, Set<() => void>>();

// Wake only this conversation. History remains authoritative across restarts
// and multiple workers. No text or session tokens are sent on this channel.
export function subscribeWebChat(id: string, wake: () => void) {
  const bucket = listeners.get(id) ?? new Set<() => void>();
  listeners.set(id, bucket);
  bucket.add(wake);
  return () => {
    bucket.delete(wake);
    if (!bucket.size) listeners.delete(id);
  };
}

export function notifyWebChat(id: string) {
  listeners.get(id)?.forEach(wake => wake());
}

export async function webChatState(sessionId: string) {
  return prisma.conversation.findUnique({
    where: { id: webIdentity(sessionId, "").conversationId, AND: [{ webInboxPhone: { not: null } }] },
    select: { botEnabled: true, assignedUserId: true, status: true },
  });
}

export type HistoryBoundary = { createdAt: Date; id: string };

export function olderThan(before?: HistoryBoundary) {
  if (!before) return {};
  return { AND: [{ OR: [
    { createdAt: { lt: before.createdAt } },
    { createdAt: before.createdAt, id: { lt: before.id } },
  ] }] };
}

// Older versions of the advisor's product picker stored this caption with each photo.
function isPickerCaption(content: string, code: string) {
  const [title, price, ...extra] = content.split(/\r?\n/);
  return extra.length === 0 && title.endsWith(` (${code})`) &&
    /^S\/ \d+\.\d{2} por unidad\.(?: Desde \d+ unidades, S\/ \d+\.\d{2} c\/u\.)?$/.test(price ?? "");
}

function deliveredWebMessages(conversationId: string): Prisma.ChatMessageWhereInput {
  return { conversationId, direction: "OUTBOUND", status: { in: ["sent", "read"] }, OR: [
    { senderType: "AGENT" }, { senderType: "BOT", id: { startsWith: "astra-" } },
    { senderType: "BOT", id: { startsWith: "shop-status-" } },
  ] };
}

export async function customerReplyTarget(tx: Prisma.TransactionClient, conversationId: string, id: string) {
  const target = !id.startsWith(sheetPrefix) && await tx.chatMessage.findFirst({
    where: { ...deliveredWebMessages(conversationId), id, messageType: { in: ["TEXT", "IMAGE"] } },
    select: { id: true, content: true, messageType: true, mediaUrl: true, senderType: true },
  });
  if (!target) throw new MessageTransportError("El mensaje ya no está disponible en este chat.");
  return storeMessageReply(target);
}

export async function readWebAgents(sessionId: string, before?: HistoryBoundary, take = 80) {
  const conversationId = webIdentity(sessionId, "").conversationId;
  const rows = await prisma.chatMessage.findMany({
    where: { ...deliveredWebMessages(conversationId), ...olderThan(before) },
    select: { id: true, content: true, createdAt: true, senderType: true, messageType: true, mediaUrl: true, metadata: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take,
  });
  const balanceInfo = (row: typeof rows[number]) => row.id.startsWith("astra-balance-")
    ? (row.metadata as { balanceOrderId?: string; partial?: boolean; total?: number } | null) : null;
  const sheetIds = rows.filter(m => m.id.startsWith(sheetPrefix)).map(m => m.id.slice(sheetPrefix.length));
  for (const row of rows) {
    const orderId = balanceInfo(row)?.balanceOrderId;
    if (typeof orderId === "string") sheetIds.push(orderId);
  }
  const sheets = sheetIds.length ? await prisma.astraSale.findMany({ where: { channel: "WEB", conversationId, orderId: { in: sheetIds } },
    select: { orderId: true, paymentReportedAt: true, confirmedAt: true, requestErpQuote: true,
      proofs:{where:{channel:"WEB",conversationId,kind:"IMAGE"},orderBy:[{receivedAt:"desc"},{id:"desc"}],take:1,select:{id:true,detectedMethod:true,receiptDetails:true}},
      order: { select: { orderNumber: true, status: true, isTest: true, total: true } } },
  }) : [];
  const attached = new Set(rows.filter(m => m.messageType === "DOCUMENT" && m.id.startsWith("astra-quote-"))
    .map(m => m.id.slice("astra-quote-".length)));
  const messages = rows.reverse().map(row => {
    const { id, content, createdAt, senderType, messageType, mediaUrl, metadata } = row;
    const info = balanceInfo(row);
    const current = info && sheets.find(s => s.orderId === info.balanceOrderId &&
      !s.confirmedAt && !s.order.isTest && s.order.status === "PENDING" &&
      Math.round(Number(s.order.total) * 100) === info.total && id === "astra-balance-" + s.proofs[0]?.id);
    const reply=readMessageReply(metadata);
    const catalogCode = messageType === "IMAGE" ? catalogPhotoCode(mediaUrl) : null;
    const advisorPhotoOnly = senderType === "AGENT" && !reply && catalogCode &&
      (!content.trim() || isPickerCaption(content, catalogCode));
    const quoteNumber = (metadata as { quoteNumber?: string } | null)?.quoteNumber;
    const sheet = id.startsWith(sheetPrefix);
    const proposal = id.startsWith("astra-web-") &&
      metadata && typeof metadata === "object" && "proposal" in metadata
      ? storedWebOrder({webOrder:metadata.proposal}) : undefined;
    const sale = sheet ? sheets.find(s => sheetPrefix + s.orderId === id) : undefined;
    const number = sale && !sale.proofs.length && !sale.confirmedAt && !sale.order.isTest &&
      sale.order.status === "PENDING" ? sale.order.orderNumber : undefined;
    return {
      id, text: info && !current ? "El saldo de este aviso se actualizó." :
        number && sale?.paymentReportedAt ? "Adjunta el comprobante de " + number + ". No vuelvas a pagar." :
        sheet && !number ? (sale?.paymentReportedAt && sale.order.status === "PENDING"
        ? "Abono en revisión para el pedido " + sale.order.orderNumber + "." +
          (recognizedMethod(sale.proofs[0])?" La foto parece de "+recognizedMethod(sale.proofs[0])+".":"")
        : "Ficha de pago cerrada para este pedido.") : content,
      createdAt, role: "assistant" as const, agent: true,
      ...(!sheet && (messageType === "TEXT" || messageType === "IMAGE") ? { replyKind: messageType, senderType } : {}),
      ...(advisorPhotoOnly ? { advisorPhotoOnly: true, text: "" } : {}),
      galleryFilter: savedGalleryFilter(metadata),
      ...(metadata && typeof metadata === "object" && "photoOnly" in metadata && typeof metadata.photoOnly === "boolean" ? { photoOnly: metadata.photoOnly } : {}),
      ...(reply?{webQuote:reply.content}:{}),
      ...(mediaUrl?.startsWith(webAssetPrefix)?{webFile:{url:mediaUrl,type:messageType}}:{}),
      ...(proposal ? {proposal} : {}),
      ...(sale && !number && rows.some(row => row.id === "shop-status-paid-" + sale.orderId ||
        row.id === "shop-status-cancel-" + sale.orderId ||
        (row.id.startsWith("astra-proof-") && sale.order.orderNumber && row.content.includes(sale.order.orderNumber) &&
          sale.proofs.length && !recognizedMethod(sale.proofs[0]))) ? {replacedSheet:true} : {}),
      ...(info && !current ? { replacedSheet: true } : {}),
      ...(current?.order.orderNumber && info?.partial ? {
        proofFor: current.order.orderNumber, paymentReported: true,
      } : {}),
      ...(number ? {
        paymentSheet: sale?.paymentReportedAt ? undefined : number,
        proofFor: sale?.paymentReportedAt ? number : undefined,
        paymentReported: Boolean(sale?.paymentReportedAt),
        requestErpQuote: !sale?.paymentReportedAt && !!sale?.requestErpQuote && !attached.has(sale.orderId),
      } : {}),
      ...(messageType === "DOCUMENT" && quoteDocumentId(mediaUrl) && typeof quoteNumber === "string"
        ? { erpDocument: quoteNumber } : {}),
      ...(messageType === "IMAGE" && mediaUrl && (catalogCode ||
        (/^astra-[a-f0-9]{64}-photo-\d+$/.test(id) && getVerifiedLocalProductImageFileName(mediaUrl))) ? { catalogPhoto: mediaUrl } : {}),
    };
  });
  return webCatalogMessages(messages);
}

// Use the same row lock for the last check before saving a generated answer
// and for human messages. Claim, transfer and release update this row too.
export async function lockWebChat(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<Control[]>`
    SELECT "botEnabled", "assignedUserId", "status" FROM "Conversation"
    WHERE id = ${id} AND channel = 'WEB' FOR UPDATE`;
  return row ?? null;
}

// Internal only. A session identifier is a private credential.
export async function activeWebSession(id: string, db: Prisma.TransactionClient) {
  const registration = await db.shopAssistantLog.findUnique({
    where: { id: webContactLogId(id) }, select: { sessionId: true },
  });
  const registered = z.string().uuid().safeParse(registration?.sessionId);
  if (registered.success && webIdentity(registered.data, "").conversationId === id &&
      await activeWebContact(db, registered.data)) return registered.data;
  // Some historical inbox messages outlive their original turn. Look up a
  // surviving turn rather than depending on a particular message being first.
  const [log] = await db.$queryRaw<Array<{ sessionId: string }>>`
    SELECT f."sessionId" FROM "ChatMessage" m
    JOIN "ShopAssistantLog" f ON f.id = split_part(m.id, ':', 2)
    WHERE m."conversationId" = ${id} AND m."senderType" = 'CUSTOMER'
      AND m.id LIKE 'shop:%:0' AND f."sessionId" IS NOT NULL
    ORDER BY m."createdAt" DESC, m.id DESC LIMIT 1`;
  const token = z.string().uuid().safeParse(log?.sessionId);
  if (!token.success || webIdentity(token.data, "").conversationId !== id || !await activeWebContact(db, token.data)) return null;
  return token.data;
}

export async function requireWebSession(id: string, db: Prisma.TransactionClient = prisma) {
  if (!await activeWebSession(id, db)) {
    throw new ConversationAssignmentError("Este historial no tiene una sesión web que pueda recibir mensajes.", 409);
  }
}

export async function sendWebMessage(id: string, input: {
  requestId: string; content: string; type: string; mediaUrl?: string; replyToMessageId?: string;
}, agentId: string, onSent?: (messageId: string) => void, authorName?: string, expectedAssigneeId = agentId) {
  const asset = input.mediaUrl ? await getWebAsset(input.mediaUrl) : undefined;
  if (asset && (asset.chat !== id || asset.type !== input.type || (asset.ownerId && asset.ownerId !== agentId))) {
    throw new MessageTransportError("El archivo no corresponde a este envío.", 403);
  }
  const code = input.type === "IMAGE" ? catalogPhotoCode(input.mediaUrl) : null;
  const quoteId = input.type === "DOCUMENT" ? quoteDocumentId(input.mediaUrl) : null;
  if ((!asset && !code && !quoteId && (input.type !== "TEXT" || input.mediaUrl)) ||
      (input.replyToMessageId && input.replyToMessageId.length > 200) || input.content.length > 4096) {
    throw new MessageTransportError("Usa un adjunto del chat, una foto del catálogo o una cotización PDF del ERP.", 400);
  }
  const { message, created } = await prisma.$transaction(async tx => {
    const state = await lockWebChat(tx, id);
    if (!state || state.botEnabled || state.status === "CERRADO" || state.assignedUserId !== expectedAssigneeId) {
      throw new ConversationAssignmentError("Toma el chat web antes de responder.", 409);
    }
    await requireWebSession(id, tx);
    let replyTo;
    if(input.replyToMessageId){
      const target=await tx.chatMessage.findFirst({where:{id:input.replyToMessageId,conversationId:id,senderType:"CUSTOMER",direction:"INBOUND"},select:{content:true,messageType:true,status:true,id:true}});
      if(!target||target.status==="deleted"||target.status==="failed")throw new MessageTransportError("El mensaje no está disponible en este chat.",409);
      const labels:Record<string,string>={IMAGE:"Imagen",VIDEO:"Video",DOCUMENT:"Documento",AUDIO:"Audio"};
      const short=target.content.replace(/\s+/g," ").trim().slice(0,160);
      replyTo={id:target.id,content:labels[target.messageType]||(/(?:\d[ -]?){7}|@|comprobante|contrase[ñn]a/i.test(short)?"Mensaje del cliente":short||"Mensaje"),senderType:"CUSTOMER"};
    }
    const quote = quoteId && await quoteForChat(tx, { channel: "WEB", conversationId: id }, quoteId);
    const doc = quote ? documentFields(quote) : null;
    if (quoteId && (!doc || input.content !== doc.content))
      throw new MessageTransportError("La cotización no pertenece a esta conversación.", 409);
    if (doc && quoteId?.startsWith(deskPrefix({ channel: "WEB", conversationId: id }) + "revision-")) {
      const sent = await tx.chatMessage.findFirst({
        where: { conversationId: id, direction: "OUTBOUND", messageType: "DOCUMENT",
          mediaUrl: doc.mediaUrl, status: { in: ["sent", "read"] } },
      });
      if (sent) return { message: sent, created: false };
    }
    const externalMessageId = "web-agent:" + input.requestId;
    const previous = await tx.chatMessage.findUnique({ where: { externalMessageId } });
    if (previous) {
      const meta = previous.metadata as { agentId?: string } | null;
      if (previous.conversationId !== id || meta?.agentId !== agentId || readMessageReply(previous.metadata)?.id!==input.replyToMessageId || previous.content !== input.content ||
          previous.messageType !== input.type || previous.mediaUrl !== (input.mediaUrl ?? null)) {
        throw new MessageTransportError("Ese envío ya se procesó.");
      }
      return { message: previous, created: false };
    }
    if (code) {
      const product = await tx.product.findFirst({
        where: { code, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
        select: { localImageUrl: true, imageUrl: true, media: { where: { type: "IMAGE" }, orderBy: { sortOrder: "asc" },
          select: { type: true, url: true } } },
      });
      if (!product || (getTelegramProductImageUrl(code, product) !== input.mediaUrl &&
          !catalogPhotoUrls(code, product).includes(input.mediaUrl || ""))) {
        throw new MessageTransportError("El producto o su foto ya no están disponibles. Revisa la ficha.", 409);
      }
    }
    const saved = await tx.chatMessage.create({ data: {
      conversationId: id, externalMessageId, direction: "OUTBOUND", senderType: "AGENT",
      ...(asset?{messageType:asset.type,mediaUrl:input.mediaUrl}:{}),
      ...(code ? { messageType: "IMAGE" as const, mediaUrl: input.mediaUrl } : {}),
      ...(doc ? { messageType: "DOCUMENT" as const, mediaUrl: doc.mediaUrl } : {}),
      content: input.content, status: "sent", createdAt: new Date(),
      metadata: { agentId, ...(replyTo?{replyTo}:{}), requestId: input.requestId, ...(authorName ? { authorName } : {}), ...(asset ? { filename: asset.name } : {}), ...doc?.metadata },
    } });
    await tx.conversation.update({
      where: { id }, data: { lastMessageAt: saved.createdAt, status: "ATENDIENDO" },
    });
    return { message: saved, created: true };
  });
  notifyWebChat(id);
  if (created) onSent?.(message.id);
  return message;
}
