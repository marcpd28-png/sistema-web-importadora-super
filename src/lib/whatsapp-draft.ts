import type { ChatMessage } from "@prisma/client";
import { prisma } from "./prisma";
import { answerShopAssistant } from "./shop-assistant";
import { composeLiveSuperBotReply, isSuperBotLiveAiEnabled } from "./super-bot-live-ai";
import { getSuperBotAutomationState } from "./super-bot-automation";

export type Turn = Pick<ChatMessage, "id" | "direction" | "senderType" | "messageType" | "content" | "status" | "createdAt"> & {
  productContextCode?: string;
  contextCategorySlug?: string;
};
type Target = { channel?: "WHATSAPP" | "WEB" | "MESSENGER"; conversationId: string; messageId: string; advisorId?: string };

async function readThread({ conversationId, advisorId }: Target): Promise<Turn[] | null> {
  const chat = await prisma.conversation.findFirst({
    where: {
      id: conversationId, channel: "WHATSAPP",
      ...(advisorId ? { assignedUserId: advisorId } : {}),
    },
    select: { messages: {
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 7,
      select: { id: true, direction: true, senderType: true, messageType: true, content: true, status: true, createdAt: true },
    } },
  });
  return chat?.messages ?? null;
}

function cleanText(text: string) {
  return text.trim().slice(0, 600)
    .replace(/https?:\/\/\S+/gi, "[enlace]")
    .replace(/\S+@\S+\.\S+/g, "[correo]")
    .replace(/\+?\d(?:[ .()-]*\d){7,}/g, "[número]");
}

function eligible(turn: Turn | undefined, messageId: string) {
  return turn && turn.id === messageId && turn.direction === "INBOUND" && turn.senderType === "CUSTOMER"
    && turn.messageType === "TEXT" && turn.status !== "deleted" && turn.content.trim().length > 0
    && Date.now() - turn.createdAt.getTime() < 86_400_000;
}

export const draftServices = {
  readThread,
  enabled: async () => isSuperBotLiveAiEnabled() && !!process.env.OPENAI_API_KEY?.trim()
    && await getSuperBotAutomationState() === "enabled",
  findFacts: answerShopAssistant,
  compose: composeLiveSuperBotReply,
};

// No messaging transport or write operation belongs in the drafting path.
export async function whatsappDraft(target: Target, deps = draftServices) {
  const stale = { error: "La conversación cambió. Revisa el último mensaje.", status: 409 } as const;
  const thread = await deps.readThread(target);
  if (!thread) return { error: "Conversación no disponible.", status: 404 } as const;
  const [latest, ...previous] = thread;
  if (!eligible(latest, target.messageId)) return stale;
  if (!await deps.enabled()) return { error: "Super Bot está desactivado o sin conexión.", status: 503 } as const;

  const message = cleanText(latest.content);
  const recentMessages = previous.reverse()
    .filter(m => m.messageType === "TEXT" && ["CUSTOMER", "AGENT", "BOT"].includes(m.senderType)
      && m.status !== "deleted" && m.status !== "failed")
    .map(m => ({ role: m.senderType === "CUSTOMER" ? "user" as const : "assistant" as const, text: cleanText(m.content) }));
  const facts = await deps.findFacts({
    message, recentMessages, maxProductCards: 3,
    productContextCode: latest.productContextCode, contextCategorySlug: latest.contextCategorySlug,
  });
  if (facts.meta?.requiresAdvisor || !facts.text.trim()) {
    return { error: "Esta consulta requiere una respuesta personal.", status: 422 } as const;
  }
  const draft = await deps.compose({ message, recentMessages, verifiedReply: facts, textOnlyDraft: true, draftChannel: target.channel });
  // Recheck ownership and freshness after the network call.
  const current = (await deps.readThread(target))?.[0];
  if (!eligible(current, latest.id) || current?.content !== latest.content || !await deps.enabled()) return stale;
  if (draft === facts) return { error: "Astra no pudo preparar un borrador verificado. Intenta de nuevo.", status: 503 } as const;
  return { text: draft.text, status: 200 } as const;
}
