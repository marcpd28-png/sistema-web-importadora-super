import "server-only";

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { lockWebChat, notifyWebChat, webMode } from "./web-chat";
import { webIdentity, syncWebTurn, type WebContact } from "./web-inbox";

type CreateShopAssistantLogInput = {
  sessionId?: string | null;
  userMessage: string;
  baseReply?: string | null;
  finalReply?: string | null;
  intent?: string | null;
  handoff?: boolean;
  usedOllama?: boolean;
  ollamaModel?: string | null;
  ollamaLatencyMs?: number | null;
  productsCount?: number;
  productIds?: string[];
  replyPayload?: Record<string, unknown> | null;
  error?: string | null;
};

export async function createShopAssistantLog(input: CreateShopAssistantLogInput, contact?: WebContact) {
  const data: Prisma.ShopAssistantLogCreateInput = {
    sessionId: input.sessionId ?? null,
    userMessage: input.userMessage,
    baseReply: input.baseReply ?? null,
    finalReply: input.finalReply ?? null,
    intent: input.intent ?? null,
    usedOllama: input.usedOllama ?? false,
    ollamaModel: input.ollamaModel ?? null,
    ollamaLatencyMs: input.ollamaLatencyMs ?? null,
    productsCount: input.productsCount ?? 0,
    productIds: input.productIds?.join(",") ?? null,
    replyPayload: input.replyPayload ? input.replyPayload as Prisma.InputJsonValue : undefined,
    error: input.error ?? null,
  };
  const id = input.sessionId ? webIdentity(input.sessionId, "").conversationId : null;
  const result = await prisma.$transaction(async tx => {
    // Serialize first-contact creation too. Never hold locks during inference.
    if (id) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    const state = id ? await lockWebChat(tx, id) : null;
    const mode = webMode(state);
    const queue = id && mode === "bot" && (input.handoff || input.intent === "web-advisor" || input.intent === "human-assistance");
    const row = await tx.shopAssistantLog.create({ data: mode === "bot" ? { ...data, createdAt: new Date() } : {
      createdAt: new Date(), sessionId: input.sessionId, userMessage: input.userMessage,
      intent: contact ? "web-contact" : "web-human",
    } });
    await syncWebTurn(tx, row, { contact });
    if (id && queue) await tx.conversation.update({
      where: { id }, data: { status: "REQUIERE_ASESOR", botEnabled: false },
    });
    return { answered: Boolean(row.finalReply), queued: Boolean(queue), createdAt: row.createdAt };
  });
  if (id && result.queued) notifyWebChat(id);
  return result;
}
