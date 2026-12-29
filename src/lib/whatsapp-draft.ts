import { publicationIds } from "./astra-publication";
import { webPhotoPrice } from "./web-photo-price";
import { customerRequest, wantsCatalog } from "./astra-guidance";
import { photoDelivery } from "./astra-photo-delivery";
import { photoIntent } from "./astra-photo-request";
import { SentPhotos, localReceipts } from "./astra-sent-photos";
import { resolveSales } from "./astra-sales-resolution";
import {sequenceDraft} from "./astra-photo-sequence";
import { inquiryDigest } from "./astra-sales-context";
import { mergeCustomers, recentTurns, unanswered } from "./astra-conversation";
import { cleanText } from "./astra-clean-text";
import { localPhotoDraft, prepareMediaDraft, selectMedia, type TurnMedia } from "./astra-media";
export { cleanText } from "./astra-clean-text";
import type { ChatMessage } from "@prisma/client";
import { prepareDraft } from "./astra-decision";
import { defaults, type Policy, type Evidence } from "./astra-policy";
import { prisma } from "./prisma";
import { reviewFacts } from "./super-bot";
import { composeLiveSuperBotReply, isSuperBotLiveAiEnabled } from "./super-bot-live-ai";
import { getSuperBotAutomationState } from "./super-bot-automation";

export type Turn = Pick<ChatMessage, "id" | "direction" | "senderType" | "messageType" | "content" | "status" | "createdAt"> & {
  media?: TurnMedia;
  unverifiedAttachment?: boolean;
  attachmentRefs?: string[];
  outgoingPhoto?: boolean;
  astraReply?: boolean;
  commercial?: import("./astra-commercial-memory").Commercial;
  quantityFor?: import("./astra-quantity-context").QuantityTarget;
  webCodes?: string[];
  webOrder?: import("./web-order").WebOrder;
  mediaUrl?: string | null;
  shopping?: Evidence["shopping"];
  productContextCode?: string;
  contextCategorySlug?: string;
};
type Target = { channel?: "WHATSAPP" | "WEB" | "MESSENGER"; conversationId: string; messageId: string; advisorId?: string; regenerate?: boolean };

async function readThread({ conversationId, advisorId }: Target, history = 0): Promise<Turn[] | null> {
  const chat = await prisma.conversation.findFirst({
    where: {
      id: conversationId, channel: "WHATSAPP",
      ...(advisorId ? { assignedUserId: advisorId } : {}),
    },
    select: { messages: {
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 13,
      select: { id: true, direction: true, senderType: true, messageType: true, content: true, mediaUrl: true, status: true, createdAt: true },
    } },
  });
  if (!chat) return null;
  if (!history || !chat.messages.length) return chat.messages;
  const incoming = await prisma.chatMessage.findMany({
    where: { conversationId, direction: "INBOUND", senderType: "CUSTOMER", messageType: "TEXT",
      OR: [{ status: null }, { status: { notIn: ["failed", "deleted"] } }],
      createdAt: { lte: chat.messages[0].createdAt } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: history + 1,
    select: { id: true, direction: true, senderType: true, messageType: true, content: true, mediaUrl: true, status: true, createdAt: true },
  });
  return mergeCustomers(chat.messages, incoming);

}

function eligible(turn: Turn | undefined, messageId: string) {
  return turn && turn.id === messageId && turn.direction === "INBOUND" && turn.senderType === "CUSTOMER"
    && turn.messageType === "TEXT" && turn.status !== "deleted" && turn.status !== "failed" && turn.content.trim().length > 0
    && Date.now() - turn.createdAt.getTime() < 86_400_000;
}

export const draftServices = {
  readThread,
  // The external writer is optional. Keep the installation and owner switches.
  enabled: async () => isSuperBotLiveAiEnabled()
    && await getSuperBotAutomationState() === "enabled",
  findFacts: reviewFacts,
  compose: composeLiveSuperBotReply,
};

// No messaging transport or write operation belongs in the drafting path.
export async function whatsappDraft(target: Target, deps = draftServices, policy: Policy = defaults, record?: (evidence: Evidence) => void,
  historyPhotos?: (evidence: Evidence) => Promise<SentPhotos>) {
  const stale = { error: "La conversación cambió. Revisa el último mensaje.", status: 409 } as const;
  const thread = await deps.readThread(target, policy.history);
  if (!thread) return { error: "Conversación no disponible.", status: 404 } as const;
  const [latest, ...previous] = thread;
  if (!eligible(latest, target.messageId)) return stale;
  if (!policy.enabled || !await deps.enabled()) return { error: "Super Bot está desactivado o sin conexión.", status: 503 } as const;

  const message = cleanText(latest.content);
  const pending = unanswered(previous, policy.history, latest);
  const publications = [...new Set([...pending,latest].flatMap(t=>publicationIds(t.content)))];
  const recentMessages = recentTurns(previous, policy.history, target.regenerate);
  const context = {
    message, recentMessages, regenerate: target.regenerate, pending: pending.map(t => cleanText(t.content)), channel: target.channel ?? "WHATSAPP",
    productContextCode: latest.productContextCode, contextCategorySlug: latest.contextCategorySlug, publications,
  };
  const source = selectMedia(latest, previous, policy, context.channel);
  const prior = previous[0];
  const priorQuestion = policy.history && source?.id === latest.id && source.media.kind === "image" && prior &&
    prior.messageType === "TEXT" && prior.direction === "INBOUND" && prior.senderType === "CUSTOMER" &&
    prior.status !== "deleted" && prior.status !== "failed" && latest.createdAt.getTime() - prior.createdAt.getTime() <= 180_000
    ? cleanText(prior.content) : undefined;
  const sequence=deps.findFacts===reviewFacts ? await sequenceDraft(context.channel,target.conversationId,thread,policy) : undefined;
  const pair=context.channel==="WEB" && policy.matchPhoto && policy.history && policy.interpretNames &&
    policy.training?.behavior?.clarification!=="review" ? webPhotoPrice(thread,new Date(0)) : undefined;
  const localCandidate=!sequence && deps.findFacts===reviewFacts && source?.media.kind==="image" &&
    ((source.id===latest.id && !pending.length) || pair?.image.id===source.id)
    ? await localPhotoDraft(context.channel,target.conversationId,pair?[pair.image,...thread.slice(2)]:thread,policy,true) : undefined;
  const local=pair && localCandidate?.status===200 && !localCandidate.evidence.mediaQuote ? undefined : localCandidate;
  const verified = sequence ?? local ?? (deps.findFacts===reviewFacts ? await resolveSales(context.channel,target.conversationId,thread,policy) : undefined);
  const draft = verified ?? (source ? await prepareMediaDraft({ ...context, conversationId: target.conversationId,
    messageId: target.messageId, priorQuestion, source: { id: source.id, media: source.media }, caption: cleanText(source.content) }, policy, deps) : await prepareDraft(context, deps, policy, !!record));
  if (draft.status !== 200) return draft;
  const digest = inquiryDigest(thread,policy.history,draft.evidence);
  let evidence: Evidence = { ...draft.evidence, batchDigest: digest, photoIntent: (draft.evidence as Evidence).photoIntent ?? photoIntent([...context.pending,message].join(" ")) };
  if (policy.catalog !== "advisor" && wantsCatalog(customerRequest(context, policy))) evidence.catalogRequested=true;
  if (evidence.photoIntent !== "request" && evidence.products.some(p => p.photo)) {
    const sent = historyPhotos && evidence.photoIntent !== "avoid" ? await historyPhotos(evidence) : new SentPhotos();
    if (!historyPhotos) sent.add(localReceipts(previous.map(m => ({ ...m, mediaUrl: m.mediaUrl ?? null }))));
    evidence = sent.filter(evidence);
  }
  // Recheck ownership and freshness after the network call.
  const refreshed = await deps.readThread(target, policy.history);
  const current = refreshed?.[0];
  if (!eligible(current, latest.id) || current?.content !== latest.content || !await deps.enabled()) return stale;
  if (!refreshed || inquiryDigest(refreshed,policy.history,evidence) !== digest) return stale;
  if (target.regenerate && JSON.stringify(recentTurns(refreshed.slice(1), policy.history, true)) !== JSON.stringify(recentMessages)) return stale;
  const checked = current && refreshed ? selectMedia(current, refreshed.slice(1), policy, context.channel) : undefined;
  if (priorQuestion && (refreshed?.[1]?.id !== prior?.id || refreshed[1].content !== prior.content || refreshed[1].status !== prior.status)) return stale;
  if (source?.id !== checked?.id || source?.media.id !== checked?.media.id || source?.media.kind !== checked?.media.kind ||
    source?.content !== checked?.content) return stale;
  const ready = photoDelivery(draft.text, evidence, policy);
  record?.(ready.evidence);
  return { text: ready.text, status: 200 } as const;
}
