import "server-only";

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { syncWebTurn, type WebContact } from "./web-inbox";

type CreateShopAssistantLogInput = {
  sessionId?: string | null;
  userMessage: string;
  baseReply?: string | null;
  finalReply?: string | null;
  intent?: string | null;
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
  await prisma.$transaction(async tx => {
    const row = await tx.shopAssistantLog.create({ data });
    await syncWebTurn(tx, row, { contact });
  });
}
