import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { MessageType, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ycloudMediaKind } from "./ycloud-media";
import { classifyTurn } from "./bot-studio/segments";
import { collectProof } from "./astra-collection";
import { flagPickup } from "./astra-pickup-shipping";

export type RecordValue = Record<string, unknown>;
export function record(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function verifyYCloudSignature(raw: string, header: string | null, secret: string) {
  if (!secret || !header) return false;
  const parts = header.split(",").map(part => part.trim().split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000) return false;
  const hash = createHmac("sha256", secret).update(timestamp + "." + raw).digest();
  return parts.some(([key, value]) => key === "s" && /^[0-9a-f]{64}$/i.test(value) && timingSafeEqual(hash, Buffer.from(value, "hex")));
}

export function phone(value: unknown) {
  const number = text(value).replace(/[\s()-]/g, "");
  return /^\+?[1-9]\d{5,14}$/.test(number) ? "+" + number.replace(/^\+/, "") : "";
}

function render(message: RecordValue) {
  const kind = text(message.type);
  const payload = record(message[kind]);
  const media: Record<string, MessageType> = {
    image: "IMAGE", audio: "AUDIO", video: "VIDEO", document: "DOCUMENT", sticker: "IMAGE",
  };
  const label: Record<string, string> = {
    image: "Imagen", audio: "Audio", video: "Video", document: "Documento", sticker: "Sticker",
  };
  const link = text(payload.link);
  const mediaUrl = ycloudMediaKind(link) ? link : null;
  let messageType: MessageType = "TEXT";
  let content = "";
  if (Object.hasOwn(media, kind)) {
    messageType = media[kind];
    content = text(payload.caption) || text(payload.filename) || label[kind];
  } else if (kind === "text") content = text(payload.body);
  else if (kind === "button") content = text(payload.text) || text(payload.payload);
  else if (kind === "interactive") {
    content = text(record(payload.button_reply).title) || text(record(payload.list_reply).title)
      || text(record(payload.nfm_reply).body) || text(record(payload.body).text) || "Respuesta interactiva";
  } else if (kind === "reaction") content = text(payload.emoji) || "Reacción eliminada";
  else if (kind === "template") content = "Plantilla de WhatsApp · " + text(payload.name);
  else if (kind === "location") {
    messageType = "LOCATION";
    content = ["Ubicación", text(payload.name), text(payload.address), [payload.latitude, payload.longitude].join(", ")].filter(Boolean).join(" · ");
  } else if (kind === "contacts" && Array.isArray(message.contacts)) {
    messageType = "CONTACT";
    content = message.contacts.map(c => {
      const contact = record(c);
      const numbers = Array.isArray(contact.phones) ? contact.phones.map(p => text(record(p).phone)) : [];
      return [text(record(contact.name).formatted_name), ...numbers].filter(Boolean).join(" · ");
    }).join("\n");
  } else if (kind === "order" && Array.isArray(payload.product_items)) {
    content = "Pedido de WhatsApp\n" + payload.product_items.map(p => {
      const item = record(p);
      return String(item.quantity) + " × " + text(item.product_retailer_id);
    }).join("\n");
  }
  const customerText = kind === "text" ? text(payload.body)
    : Object.hasOwn(media, kind) ? text(payload.caption)
    : kind === "button" ? text(payload.text)
    : kind === "interactive" ? text(record(payload.button_reply).title) || text(record(payload.list_reply).title)
    : "";
  return { messageType, mediaUrl, customerText, content: content || ("Mensaje de WhatsApp · " + (kind || "contenido no disponible")) };
}

const statuses = ["pending", "uncertain", "accepted", "sent", "failed", "delivered", "read"];
export function nextStatus(previous: string | null, next: string) {
  return previous && statuses.indexOf(previous) > statuses.indexOf(next) ? previous : next;
}

export function decodeYCloudEvent(event: RecordValue, sender: string) {
  const inbound = event.type === "whatsapp.inbound_message.received";
  if (!inbound && event.type !== "whatsapp.message.updated") return null;
  const message = record(inbound ? event.whatsappInboundMessage : event.whatsappMessage);
  const business = phone(inbound ? message.to : message.from);
  if (!phone(sender) || (business && business !== phone(sender)) || (inbound && !business)) return null;
  const number = phone(inbound ? message.from : message.to);
  const user = text(inbound ? message.fromUserId : message.recipientUserId ?? message.toUserId ?? message.recipient);
  const address = number || (/^[A-Z]{2}\.(?:ENT\.)?[\w-]{1,105}$/.test(user) ? user : "");
  const wamid = text(message.wamid);
  const providerId = text(message.id);
  const identity = wamid || providerId;
  if (!identity || !address) return null;
  const externalMessageId = identity.length <= 120 ? identity : "wa:" + createHash("sha256").update(identity).digest("hex");
  const at = new Date(text(message.sendTime) || text(message.createTime) || text(event.createTime) || Date.now());
  if (!Number.isFinite(at.getTime())) return null;
  const status = text(message.status);
  return {
    ...render(message), address, number, inbound, externalMessageId, providerId, wamid,
    status: inbound ? "delivered" : statuses.includes(status) ? status : "accepted",
    name: text(record(message.customerProfile).name).slice(0, 180),
    reference: text(message.externalId),
    quote: text(record(message.context).id) || text(record(message.reaction).message_id),
    timestamp: new Date(Math.min(at.getTime(), Date.now())),
    fileName: text(record(message.document).filename).slice(0, 220),
  };
}

export type YCloudEvent = NonNullable<ReturnType<typeof decodeYCloudEvent>>;

// Use the same lock for sends, webhooks and replay. No network call runs inside this transaction.
export async function lockWhatsApp(tx: Prisma.TransactionClient, address: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"WHATSAPP:" + address}, 0))`;
}

export async function saveYCloudEvent(event: YCloudEvent, historical = false) {
  return prisma.$transaction(async tx => {
    await lockWhatsApp(tx, event.address);
    const direction = event.inbound ? "INBOUND" : "OUTBOUND";
    const localId = /^waout:[0-9a-f-]{36}$/i.test(event.reference) ? event.reference : "";
    const previous = await tx.chatMessage.findFirst({
      where: {
        direction, conversation: { channel: "WHATSAPP", contact: { externalId: event.address } },
        OR: [
          { externalMessageId: event.externalMessageId },
          ...(!event.inbound && localId ? [{ id: localId }] : []),
          ...(!event.inbound && event.providerId ? [{ id: "ycloud:" + event.providerId }] : []),
        ],
      },
    });
    const delivery = {
      provider: "ycloud", providerId: event.providerId, wamid: event.wamid,
      ...(event.fileName ? { fileName: event.fileName } : {}),
      ...(event.status === "failed" ? { error: "WhatsApp no pudo entregar este mensaje." } : {}),
    };
    if (previous) {
      if (!event.inbound) {
        const metadata = record(previous.metadata);
        await tx.chatMessage.update({
          where: { id: previous.id },
          data: {
            status: nextStatus(previous.status, event.status),
            externalMessageId: event.wamid ? event.externalMessageId : previous.externalMessageId ?? event.externalMessageId,
            metadata: { ...metadata, ...delivery, wamid: event.wamid || text(metadata.wamid) } as Prisma.InputJsonObject,
          },
        });
      }
      return { duplicate: true };
    }

    const externalId = event.address;
    const contact = await tx.chatContact.upsert({
      where: { channel_externalId: { channel: "WHATSAPP", externalId } },
      create: {
        channel: "WHATSAPP", externalId, name: event.name || event.number || "Cliente de WhatsApp",
        phone: event.number || null, phoneNormalized: event.number.slice(1) || null,
      },
      update: event.name && event.inbound ? { name: event.name } : {},
    });
    const current = await tx.conversation.findFirst({
      where: { contactId: contact.id, channel: "WHATSAPP" }, orderBy: { lastMessageAt: "desc" },
    });
    const newer = !current || current.lastMessageAt <= event.timestamp;
    const unread = event.inbound && !historical && (!current?.lastReadAt || current.lastReadAt < event.timestamp);
    const status = event.inbound && !current?.assignedUserId ? "REQUIERE_ASESOR" : "ATENDIENDO";
    const conversation = current ?? await tx.conversation.create({
      data: { contactId: contact.id, channel: "WHATSAPP", botEnabled: false, status, lastMessageAt: event.timestamp },
    });
    const quote = event.quote ? await tx.chatMessage.findFirst({
      where: { conversationId: conversation.id, externalMessageId: event.quote },
      select: { id: true, content: true, senderType: true },
    }) : null;
    const saved = await tx.chatMessage.create({
      data: {
        ...(!event.inbound && event.providerId ? { id: "ycloud:" + event.providerId } : {}),
        conversationId: conversation.id, externalMessageId: event.externalMessageId, direction,
        senderType: event.inbound ? "CUSTOMER" : "AGENT",
        content: event.content, messageType: event.messageType, mediaUrl: event.mediaUrl,
        createdAt: event.timestamp, status: event.status,
        metadata: {
          ...delivery, ...(quote ? { replyTo: quote } : {}),
          ...(!event.inbound ? { author: "WhatsApp · YCloud" } : {}),
          ...(historical ? { historical: true } : {}),
        },
      },
    });
    const since = event.inbound && !historical &&
      (await tx.astraDeliveryChannel.findUnique({where:{channel:"WHATSAPP_VENTAS"}}))?.enabledFrom;
    const allowed = !!since && event.timestamp >= since;
    const startSales = allowed && !current?.assignedUserId && (!current || current.botEnabled || (current.lastMessageAt < since &&
      !await tx.chatMessage.findFirst({where:{conversationId:conversation.id,senderType:"AGENT",
        createdAt:{gte:new Date(+event.timestamp-86400000)}},select:{id:true}})));
    if (allowed) {
      const kind = event.messageType==="IMAGE" && event.content!=="Sticker" ? "IMAGE" :
        event.messageType==="DOCUMENT" && /\.pdf$/i.test(event.fileName) ? "PDF" : undefined;
      await collectProof(tx,{channel:"WHATSAPP",conversationId:conversation.id,messageId:saved.id,
        receivedAt:event.timestamp,text:event.content,files:kind && event.mediaUrl ? [{kind,attachmentId:""}] : []});
    }
    if (event.inbound && !historical && event.customerText) {
      await classifyTurn(tx, { channel: "whatsapp", conversationId: conversation.id }, event.customerText, event.timestamp);
    }
    if (newer || unread) {
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          ...(newer ? { lastMessageAt: event.timestamp, status, botEnabled: startSales } : {}),
          ...(unread ? { unreadCount: { increment: 1 } } : {}),
        },
      });
    }
    if (event.inbound && !historical && newer && event.customerText)
      await flagPickup(tx,{channel:"WHATSAPP",conversationId:conversation.id},event.customerText,event.timestamp);
    return { duplicate: false };
  });
}
export function deliveryFailure(httpStatus:number, body:Record<string,unknown>){
  const error=record(body.error);
  const code=String(error.code ?? body.errorCode ?? "");
  const billingFailure=httpStatus===402 || /insufficient.{0,20}(balance|funds|credits?)|balance.{0,20}(insufficient|low|exhausted)/i
    .test([code,error.message,body.errorMessage].join(" "));
  return {httpStatus,billingFailure,...(/^(?:[A-Z][A-Z_0-9]{1,60}|\d{3,8})$/.test(code)?{failureCode:code}:{})};
}
