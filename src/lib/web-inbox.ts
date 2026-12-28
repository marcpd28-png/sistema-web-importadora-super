import { createHash } from "node:crypto";
import type { Prisma, ShopAssistantLog } from "@prisma/client";
import { z } from "zod";
import { MessageTransportError } from "./message-transport-error";
import { webContactSchema, webDisplayName, type WebContact } from "./web-contact";
import { storedWebOrder } from "./web-order";
import { readMessageReply } from "./message-reply";
import { classifyTurn } from "./bot-studio/segments";

export { webContactSchema, type WebContact } from "./web-contact";

type Turn = Pick<ShopAssistantLog, "id" | "sessionId" | "createdAt" | "userMessage" | "finalReply" | "replyPayload">
  & Partial<Pick<ShopAssistantLog, "intent">>;

export const activeCustomerChats: Prisma.ConversationWhereInput = {
  OR: [{ channel: { not: "WEB" } }, { webInboxPhone: { not: null } }],
};

export const webContactLogId = (conversationId: string) => "contact-" + conversationId;
export const legacyWebContactText = "Compartí mis datos de contacto.";
export const withoutLegacyWebContact: Prisma.ChatMessageWhereInput = {
  OR: [
    { status: null },
    { status: { not: "deleted" } },
    { senderType: { not: "CUSTOMER" } },
    { content: { not: legacyWebContactText } },
    { id: { not: { startsWith: "shop:" } } },
  ],
};

// The session UUID is a bearer secret for history. Never put it in a contact,
// the display code, message metadata, API links or the searchable inbox.
export function webIdentity(sessionId: string | null, logId: string) {
  const key = sessionId ? "session:" + sessionId : "unlinked:" + logId;
  const digest = createHash("sha256").update("shop-assistant:v1:" + key).digest("hex");
  return {
    code: "WEB-" + digest.slice(0, 10).toUpperCase(),
    externalId: "store-chat:" + digest,
    conversationId: "web_" + digest,
  };
}

export class WebContactRequired extends MessageTransportError {
  constructor() { super("Completa tu nombre y celular para continuar.", 409); }
}

export class WebPhoneConflict extends MessageTransportError {
  constructor() {
    super("Este número ya tiene una conversación. Usa el navegador donde iniciaste el chat o revisa el número ingresado.", 409);
  }
}

// A contact event alone is insufficient: old Messenger imports could contain just a name.
export async function activeWebContact(db: Prisma.TransactionClient, sessionId: string) {
  const { conversationId, externalId } = webIdentity(sessionId, "");
  const chat = await db.conversation.findUnique({
    where: { id: conversationId, channel: "WEB",
      contact: { is: { channel: "WEB", externalId } } },
    select: { webInboxPhone: true, contact: { select: { name: true, phone: true } } },
  });
  if (!chat || !chat.webInboxPhone || chat.contact.phone !== chat.webInboxPhone) return null;
  const parsed = webContactSchema.safeParse({ name: webDisplayName(chat.contact.name), phone: chat.contact.phone });
  return parsed.success ? parsed.data : null;
}

const product = z.object({
  code: z.string().max(64), name: z.string().max(500),
  imageUrl: z.string().regex(/^\/uploads\/products\/[a-zA-Z0-9._-]+$/).catch(""),
  unitPrice: z.string().max(40).catch(""),
  wholesalePrice: z.string().max(40).catch(""),
  wholesaleMinQty: z.number().int().positive().catch(0),
});

export function inboxMessages(row: Turn, conversationId: string): Prisma.ChatMessageCreateManyInput[] {
  if (row.intent === "web-contact" || (!row.userMessage && !row.finalReply)) return [];
  const createdAt = row.createdAt;
  const key = "shop:" + row.id;
  const photo = /^photo-[a-f0-9]{64}$/.test(row.id);
  const voice = /^voice-[a-f0-9]{64}$/.test(row.id);
  const webOrder = row.id.startsWith("order-") ? storedWebOrder(row.replyPayload) : undefined;
  const replyTo = readMessageReply(row.replyPayload);
  const messages: Prisma.ChatMessageCreateManyInput[] = [{
    id: key + ":0", externalMessageId: key + ":0", direction: "INBOUND", senderType: "CUSTOMER",
    conversationId, createdAt, content: row.userMessage,
    ...(voice || photo ? { messageType: photo ? "IMAGE" as const : "AUDIO" as const, mediaUrl: "/api/admin/messages/" + encodeURIComponent(key + ":0") + "/media" } : {}),
    ...(webOrder ? { metadata: { webOrder } } : replyTo ? { metadata: { replyTo } } : {}),
  }];
  if (row.finalReply) {
    const reply = z.object({ products: z.array(z.unknown()) }).safeParse(row.replyPayload);
    const products = reply.success ? reply.data.products.slice(0, 12).flatMap(item => {
      const result = product.safeParse(item);
      return result.success ? [result.data] : [];
    }) : [];
    messages.push({
      id: key + ":1", externalMessageId: key + ":1", direction: "OUTBOUND", senderType: "BOT",
      conversationId, createdAt, content: row.finalReply,
      ...(products.length ? { metadata: { webProducts: products } } : {}),
    });
  }
  return messages;
}

// Historical imports and live requests use the same keys. Importing a second
// time must never reopen a chat, replace a name or change its read state.
export async function syncWebTurn(
  tx: Prisma.TransactionClient, row: Turn,
  options: { historical?: boolean; contact?: WebContact; customerText?: string } = {},
) {
  const { code, externalId, conversationId } = webIdentity(row.sessionId, row.id);
  const channel = "WEB" as const;
  const createdAt = row.createdAt;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
  if (options.historical) {
    // Replays may add messages to existing histories but must never create anonymous chats.
    if (!await tx.conversation.findUnique({ where: { id: conversationId, channel }, select: { id: true } })) return 0;
  } else if (options.contact && row.sessionId) {
    const details = webContactSchema.parse(options.contact);
    const phone = details.phone;
    // Registration never replaces a phone owner. Resuming a customer's existing
    // chat is handled separately, without adding a new log or greeting.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"web-phone:" + phone}, 0))`;
    const owner = await tx.conversation.findUnique({ where: { webInboxPhone: phone }, select: { id: true } });
    if (owner && owner.id !== conversationId) throw new WebPhoneConflict();
    const identity = {
      name: details.name + " · " + code, phone, phoneNormalized: phone.slice(1),
      ...(details.location !== undefined ? { location: details.location || null } : {}),
    };
    const contact = await tx.chatContact.upsert({
      where: { channel_externalId: { channel, externalId } },
      create: { channel, externalId, createdAt, ...identity }, update: identity, select: { id: true },
    });
    await tx.conversation.upsert({
      where: { id: conversationId },
      create: { id: conversationId, channel, contactId: contact.id, createdAt, lastMessageAt: createdAt, webInboxPhone: phone },
      update: { webInboxPhone: phone },
    });
    // A previous verified number cannot remain linked after a change of contact.
    if (!owner) await tx.webHistoryBinding.deleteMany({ where: { conversationId } });
  } else if (!row.sessionId || !await activeWebContact(tx, row.sessionId)) {
    throw new WebContactRequired();
  }
  const messages = inboxMessages(row, conversationId);
  if (!messages.length) return 0;
  const inserted = await tx.chatMessage.createMany({ data: messages, skipDuplicates: true });
  if (inserted.count) {
    // Ignore historical imports and generated notices (calls, shared contact details, etc.).
    if (!options.historical && options.customerText) {
      await classifyTurn(tx, { channel: "web", conversationId }, options.customerText, createdAt);
    }
    await tx.conversation.updateMany({
      where: { id: conversationId, lastMessageAt: { lte: createdAt } },
      data: { lastMessageAt: createdAt, ...(!options.historical ? { unreadCount: { increment: 1 } } : {}) },
    });
  }
  return inserted.count;
}
