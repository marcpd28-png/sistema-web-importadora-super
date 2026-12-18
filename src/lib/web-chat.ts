import type { Conversation, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { ConversationAssignmentError } from "./conversation-assignment";
import { MessageTransportError } from "./message-transport-error";

type Control = Pick<Conversation, "botEnabled" | "assignedUserId" | "status">;

export function webMode(state: Control | null) {
  return state?.assignedUserId ? "advisor" : "waiting";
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
    where: { id: webIdentity(sessionId, "").conversationId },
    select: { botEnabled: true, assignedUserId: true, status: true },
  });
}

export async function readWebAgents(sessionId: string) {
  const conversationId = webIdentity(sessionId, "").conversationId;
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId, senderType: "AGENT", direction: "OUTBOUND", status: "sent" },
    select: { id: true, content: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 80,
  });
  return rows.reverse().map(({ id, content, createdAt }) => ({
    id, text: content, createdAt, role: "assistant" as const, agent: true,
  }));
}

// Use the same row lock for the last check before saving a generated answer
// and for human messages. Claim, transfer and release update this row too.
export async function lockWebChat(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<Control[]>`
    SELECT "botEnabled", "assignedUserId", "status" FROM "Conversation"
    WHERE id = ${id} AND channel = 'WEB' FOR UPDATE`;
  return row ?? null;
}

export async function requireWebSession(id: string, db: Prisma.TransactionClient = prisma) {
  const first = await db.chatMessage.findFirst({
    where: { conversationId: id, senderType: "CUSTOMER", id: { startsWith: "shop:" } },
    select: { id: true },
  });
  const log = first && await db.shopAssistantLog.findUnique({
    where: { id: first.id.split(":")[1] }, select: { sessionId: true },
  });
  const token = z.string().uuid().safeParse(log?.sessionId);
  if (!token.success || webIdentity(token.data, "").conversationId !== id) {
    throw new ConversationAssignmentError("Este historial no tiene una sesión web que pueda recibir mensajes.", 409);
  }
}

export async function sendWebMessage(id: string, input: {
  requestId: string; content: string; type: string; mediaUrl?: string; replyToMessageId?: string;
}, agentId: string, onSent?: (messageId: string) => void) {
  if (input.type !== "TEXT" || input.mediaUrl || input.replyToMessageId || input.content.length > 4096) {
    throw new MessageTransportError("El chat web admite mensajes de texto de hasta 4096 caracteres.", 400);
  }
  const { message, created } = await prisma.$transaction(async tx => {
    const state = await lockWebChat(tx, id);
    if (!state || state.botEnabled || state.assignedUserId !== agentId) {
      throw new ConversationAssignmentError("Toma el chat web antes de responder.", 409);
    }
    await requireWebSession(id, tx);
    const externalMessageId = "web-agent:" + input.requestId;
    const previous = await tx.chatMessage.findUnique({ where: { externalMessageId } });
    if (previous) {
      const meta = previous.metadata as { agentId?: string } | null;
      if (previous.conversationId !== id || meta?.agentId !== agentId || previous.content !== input.content) {
        throw new MessageTransportError("Ese envío ya se procesó.");
      }
      return { message: previous, created: false };
    }
    const saved = await tx.chatMessage.create({ data: {
      conversationId: id, externalMessageId, direction: "OUTBOUND", senderType: "AGENT",
      content: input.content, status: "sent", createdAt: new Date(),
      metadata: { agentId, requestId: input.requestId },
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
