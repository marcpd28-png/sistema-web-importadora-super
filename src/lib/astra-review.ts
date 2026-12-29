import { turnTrace } from "./astra-turn-trace";
import { SentPhotos, localReceipts, messengerReceipts } from "./astra-sent-photos";
import { mergeCustomers, restoreSearch, turnDigest, validCustomer, type SavedSearch } from "./astra-conversation";
import { galleryVersion } from "./astra-policy";
import { currentPolicy } from "./astra-policy-store";
import type { Evidence } from "./astra-policy";
import type { AstraDraft, ChatMessage } from "@prisma/client";
import { prisma } from "./prisma";
import { orderMessage } from "./astra-web-order";
import { storedWebOrder } from "./web-order";
import { withoutLegacyWebContact } from "./web-inbox";
import { draftServices, whatsappDraft, type Turn } from "./whatsapp-draft";
import { readQuantityTarget } from "./astra-quantity-context";
import { readCommercial } from "./astra-commercial-memory";
import { socialConversationHistory } from "./social-inbox-history";
import { socialAttachmentKind, type SocialMessage } from "./social-inbox";

export type DraftTarget = {
  channel: "WHATSAPP" | "WEB" | "MESSENGER";
  conversationId: string;
  messageId: string;
};

export const draftLifetime = 86_400_000;
const media: Partial<Record<ChatMessage["messageType"], string>> = {
  IMAGE: "una imagen", VIDEO: "un video", AUDIO: "un audio", DOCUMENT: "un documento",
  LOCATION: "una ubicación", CONTACT: "un contacto",
};

function describeAttachment(kind: string) {
  return "El cliente compartió " + kind + " sin contenido verificado. Pide una aclaración breve.";
}

function messengerMedia(m: SocialMessage): Turn["media"] {
  if (m.messageType !== "incoming" || m.deletedAt || !m.attachments?.length) return;
  const file = m.attachments[0];
  if (m.attachments.length > 1) {
    const images = m.attachments.every(f => socialAttachmentKind(f)==="image" && !!f.id)
      ? m.attachments.map(f=>f.id) : undefined;
    return { kind:"multiple", id:"", ...(images ? {images} : {}) };
  }
  const kind = socialAttachmentKind(file);
  return kind === "image" || kind === "audio" ? { kind, id: file.id } : undefined;
}

export function messengerTurns(messages: SocialMessage[]): Turn[] {
  return messages.filter(m => !m.systemEvent && ["incoming", "outgoing"].includes(m.messageType))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id, "en", { numeric: true }))
    .map(m => ({
      id: m.id, createdAt: new Date(m.createdAt),
      direction: m.messageType === "incoming" ? "INBOUND" : "OUTBOUND",
      senderType: m.messageType === "incoming" ? "CUSTOMER" : "AGENT",
      ...(m.messageType === "outgoing" && m.authorName==="Astra"?{astraReply:true}:{}),
      messageType: "TEXT", status: m.deletedAt ? "deleted" : m.sendError ? "failed" : "sent",
      media: messengerMedia(m), outgoingPhoto: m.messageType === "outgoing" && !!m.attachments?.length,
      ...(m.messageType === "incoming" && !m.text?.trim()
        ? { unverifiedAttachment: true, attachmentRefs: m.attachments?.map(f => f.id) ?? [] } : {}),
      content: m.text?.replace(/(https:\/\/tiendavirtualsuper\.com\/catalogo(?:\?buscar=[a-zA-Z0-9_%.-]+)?)#astra=[a-f0-9]{48}/g, "$1")
        .trim() || describeAttachment("un adjunto"),
    }));
}

// The messenger API paginates every photo as a separate message. Walk
// backwards only in this verified conversation. Keep the immediate adviser
// boundary even if the first page contains only a few records.
export async function messengerHistory(initial: { data: SocialMessage[]; nextCursor: string | null },
  history: number, read: (cursor: string) => Promise<{ data: SocialMessage[]; nextCursor: string | null }>) {
  const first = messengerTurns(initial.data);
  const limit=history && (first[0]?.media || first[1]?.media || first[1]?.content.startsWith("Recibí ")) ? 34 : 13;
  const raw = first.slice(0, limit);
  if (!history || !raw.length) return raw;
  const customers = new Map(first.slice(1).filter(validCustomer).map(m => [m.id, m]));
  const visited = new Set<string>();
  let cursor = initial.nextCursor;
  while (cursor && (customers.size < history || (limit>13 && raw.length<limit && raw.at(-1)?.media)) && !visited.has(cursor) && visited.size < 100) {
    visited.add(cursor);
    const page = await read(cursor);
    for (const m of messengerTurns(page.data)) {
      if (m.id === raw[0].id || m.createdAt > raw[0].createdAt) continue;
      if (raw.length < (limit>13?limit:history+1) && !raw.some(t => t.id === m.id)) raw.push(m);
      if (validCustomer(m)) customers.set(m.id, m);
    }
    cursor = page.nextCursor;
  }
  return mergeCustomers(raw, [...customers.values()].slice(0, history));
}

async function restoreConversation(target: DraftTarget, turns: Turn[], history: number) {
  if (!history || turns[0]?.id !== target.messageId) return turns;
  const ids = turns.slice(1).filter(validCustomer).slice(0, history).map(m => m.id);
  if (!ids.length) return turns;
  // Never load previous photos, draft text or customer identifiers as search criteria.
  const saved = await prisma.$queryRaw<SavedSearch[]>`
    SELECT "messageId", "evidence"->>'turnDigest' AS digest, "evidence"->'shopping' AS shopping
    FROM "AstraDraft" WHERE "channel" = ${target.channel} AND "conversationId" = ${target.conversationId}
    AND "messageId" = ANY(${ids}::text[]) AND "state" IN ('ready','manual-ready')`;
  return restoreSearch(turns, saved);
}

export async function reviewThread(target: DraftTarget, history = 0,
  observe?: (page: { data: SocialMessage[]; nextCursor: string | null }) => void): Promise<Turn[] | null> {
  const { channel, conversationId } = target;
  if (channel === "MESSENGER") {
    const page = await socialConversationHistory("messenger", conversationId, null, true);
    observe?.(page);
    const turns = await messengerHistory(page, history, async cursor => {
      const previous = await socialConversationHistory("messenger", conversationId, cursor, true);
      observe?.(previous);
      return previous;
    });
    return restoreConversation(target, turns, history);
  }
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, channel, contact: { is: { OR: [
      { externalId: null }, { externalId: { not: { startsWith: "SIMULATOR:" } } },
    ] } } },
    select: { messages: {
      ...(channel === "WEB" ? { where: withoutLegacyWebContact } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: history ? 34 : 13,
      select: { id: true, direction: true, senderType: true, messageType: true, content: true,
        status: true, createdAt: true, metadata: true },
    } },
  });
  if (!conversation) return null;
  const raw = conversation.messages[0]?.messageType==="IMAGE" || conversation.messages[1]?.messageType==="IMAGE" || conversation.messages[1]?.content.startsWith("Recibí ")
    ? conversation.messages : conversation.messages.slice(0,13);
  const previous = history && raw[0]?.id === target.messageId ? await prisma.chatMessage.findMany({
    where: { conversationId, direction: "INBOUND", senderType: "CUSTOMER", createdAt: { lte: raw[0].createdAt },
      OR: [{ status: null }, { status: { notIn: ["failed", "deleted"] } }] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: history + 1,
    select: { id: true, direction: true, senderType: true, messageType: true, content: true,
      status: true, createdAt: true, metadata: true },
  }) : [];
  const seen = new Set(raw.map(m => m.id));
    const messages=[...raw, ...previous.filter(t => !seen.has(t.id))];
    // Ignore historical registration events. Only the verified form submission
    // is excluded from previous customer questions, never the latest turn.
    const possible = channel==="WEB" ? messages.slice(1).filter(m=>m.senderType==="CUSTOMER" &&
      m.content==="Compartí mis datos de contacto." && /^shop:[a-z0-9_-]+:0$/i.test(m.id)) : [];
    const forms = possible.length ? await prisma.shopAssistantLog.findMany({
      where:{id:{in:possible.map(m=>m.id.slice(5,-2))},intent:"web-contact"},select:{id:true},
    }) : [];
    const turns: Turn[] = messages.filter(m=>!forms.some(form=>m.id==="shop:"+form.id+":0")).map(m => {
    const meta = m.metadata as Record<string, unknown> | null;
    const webCodes = channel === "WEB" && m.senderType === "BOT" && m.direction === "OUTBOUND" &&
      m.id.startsWith("shop:") && Array.isArray(meta?.webProducts)
      ? meta.webProducts.slice(0, 12).flatMap(item => typeof item?.code === "string" ? [item.code] : [])
      : undefined;
    const label = media[m.messageType];
    const caption = m.content.trim();
    const imageCaption = ["IMAGE", "VIDEO"].includes(m.messageType) &&
      !["Imagen", "Video", "Sticker"].includes(caption) ? caption : "";
    return {
      ...m, messageType: "TEXT" as const, ...(m.senderType==="BOT" && (m.id.startsWith("astra-") ||
        (channel==="WHATSAPP" && m.direction==="OUTBOUND" && m.id.startsWith("waout:") && meta?.astra===true && !meta.paymentSheet))
        ? {astraReply:true}:{}), outgoingPhoto: m.direction === "OUTBOUND" && !!label,
      content: label ? imageCaption || describeAttachment(label) : caption,
      media: (channel === "WHATSAPP" || (channel==="WEB" &&
        ((m.messageType==="IMAGE" && /^shop:photo-[a-f0-9]{64}:0$/.test(m.id)) ||
         (m.messageType==="AUDIO" && /^shop:voice-[a-f0-9]{64}:0$/.test(m.id))))) && m.direction === "INBOUND" && m.status !== "deleted" &&
        (m.messageType === "IMAGE" || m.messageType === "AUDIO") && caption !== "Sticker"
        ? { kind: m.messageType === "IMAGE" ? "image" as const : "audio" as const, id: m.id } : undefined,
      commercial: m.direction === "OUTBOUND" && m.senderType === "BOT" ? readCommercial(meta?.commercial) : undefined,
      webCodes, quantityFor: m.direction === "OUTBOUND" && m.senderType === "BOT" ? readQuantityTarget(meta?.quantityFor) : undefined,
      webOrder: channel === "WEB" && orderMessage.test(m.id) && m.senderType === "CUSTOMER" &&
        m.direction === "INBOUND" ? storedWebOrder(meta) : undefined,
      productContextCode: typeof meta?.productContextCode === "string" ? meta.productContextCode : undefined,
      contextCategorySlug: typeof meta?.contextCategorySlug === "string" ? meta.contextCategorySlug : undefined,
    };
  });
  return restoreConversation(target, turns, history);
}

export function latestCustomer(turns: Turn[] | null, messageId: string) {
  const m = turns?.[0];
  if (!m || m.id !== messageId || m.senderType !== "CUSTOMER" || m.direction !== "INBOUND" ||
      m.status === "deleted" || m.status === "failed" || !m.content.trim() || !(Date.now() - m.createdAt.getTime() < draftLifetime)) return null;
  return m;
}

// Background discovery and inbox requests race safely on this unique key.
// Only the worker can generate text. Neither side can deliver it to a customer.
export async function queueDrafts(rows: Array<DraftTarget & { receivedAt: Date }>, manual = false) {
  if (!rows.length) return;
  // Prisma writes DateTime as UTC into timestamp(3) without a time zone.
  const dueAt = new Date();
  const state = manual ? "manual-pending" : "pending";
  await prisma.astraDraft.createMany({ data: rows.map(row => ({ ...row, dueAt, state })), skipDuplicates: true });
}

// Use the authoritative outbound history, separate from the short window
// of conversational preferences. Never count a preview, an upload or a draft.
export async function localSentPhotos(target: DraftTarget) {
  const sent = new SentPhotos();
  const { conversationId, channel } = target;
  if (channel === "MESSENGER") return sent;
  const owner = await prisma.conversation.findFirst({
    where: { id: conversationId, channel }, select: { contactId: true },
  });
  if (!owner) return sent;
  const rows = await prisma.chatMessage.findMany({
    where: { direction: "OUTBOUND", messageType: "IMAGE", status: { in: ["sent", "delivered", "read"] },
      ...(channel === "WEB" ? { conversationId } : { conversation: { channel, contactId: owner.contactId } }) },
    select: { direction: true, messageType: true, status: true, mediaUrl: true, content: true },
  });
  sent.add(localReceipts(rows));
  return sent;
}

export function messengerPhotoHistory() {
  const sent = new SentPhotos();
  let cursor: string | null = null;
  const seen = new Set<string>();
  function observe(page: { data: SocialMessage[]; nextCursor: string | null }) {
    sent.add(messengerReceipts(page.data));
    cursor = page.nextCursor;
  }
  async function load(evidence: Evidence, read: (cursor: string) => Promise<{ data: SocialMessage[]; nextCursor: string | null }>) {
    while (cursor && !seen.has(cursor) && seen.size < 100 && !sent.covers(evidence)) {
      seen.add(cursor);
      observe(await read(cursor));
    }
    return sent;
  }
  return { observe, load };
}

export async function runDraft(job: AstraDraft) {
  const started = Date.now();
  const target: DraftTarget = {
    channel: job.channel as DraftTarget["channel"], conversationId: job.conversationId, messageId: job.messageId,
  };
  // The dispatcher and its recovery loop only consume unprefixed states.
  // A manual draft stays private across retries, policy changes and worker restarts.
  const manual = job.state === "manual-running";
  const where = { ...target, state: manual ? "manual-running" : "running", attempts: job.attempts, dueAt: job.dueAt };
  let policyRevision = job.policyRevision;
  let evidence: Evidence | undefined;
  const finish = async (state: string, text: string | null = null, delay = 0) => {
    const result = await prisma.astraDraft.updateMany({ where, data: { state: manual ? "manual-" + state : state, text, policyRevision,
      evidence: state === "ready" ? evidence : undefined, dueAt: new Date(Date.now() + delay) } });
    turnTrace(job,"draft",started,manual ? "private" : "generation",result.count ? state : "superseded",evidence);
    return result;
  };
  try {
    if (target.channel === "WHATSAPP" && await (await import("./ycloud-usage")).whatsappBotPaused())
      return await finish("paused");
    const policy = await currentPolicy(target.channel);
    policyRevision = policy.revision;
    if (!policy.config.enabled) return await finish("paused");
    // Allow a burst of photos to settle before starting expensive local OCR.
    const wait=+job.receivedAt+7500-Date.now();
    if(!manual && wait>0 && wait<=7500 && target.channel!=="WEB"){
      const last=(await reviewThread(target,0))?.[0];
      if(last?.id===target.messageId && (last.media?.kind==="image" || last.media?.images?.length))
        return await finish("pending",null,wait);
    }
    let digest: string | undefined;
    const photos = messengerPhotoHistory();
    const result = await whatsappDraft({ ...target, regenerate: manual }, { ...draftServices, readThread: async (_, history) => {
      const turns = await reviewThread(target, history, history !== undefined ? photos.observe : undefined);
      if (turns?.[0] && history) digest = turnDigest(turns[0]);
      return turns;
    } },
      policy.config, value => { evidence = { comparison: false, ...value, photoPolicy: policy.config.allProductPhotos, galleryVersion,
        ...(value.shopping && digest ? { turnDigest: digest } : {}) }; },
      e => target.channel === "MESSENGER"
        ? photos.load(e, cursor => socialConversationHistory("messenger", target.conversationId, cursor, true))
        : localSentPhotos(target));
    if ((await currentPolicy(target.channel)).revision !== policyRevision) return await finish("pending");
    if (result.status === 200) return await finish("ready", result.text);
    if (result.status === 404 || result.status === 409) return await finish("stale");
    if (result.status === 422) return await finish("review");
  } catch {
    // Re-read the thread on retry, without logging customer data.
  }
  return job.attempts < 2 ? finish("pending", null, 5000) : finish("failed");
}

export async function claimDraft() {
  const jobs = await prisma.$queryRaw<AstraDraft[]>`
    UPDATE "AstraDraft" SET state=CASE WHEN state IN ('manual-pending','manual-running') THEN 'manual-running' ELSE 'running' END,
      attempts=attempts+1, "dueAt"=(now() AT TIME ZONE 'UTC')+interval '150 seconds'
    WHERE ("channel","conversationId","messageId") = (
      SELECT "channel","conversationId","messageId" FROM "AstraDraft"
      WHERE "state" IN ('pending','running','manual-pending','manual-running') AND "dueAt"<=(now() AT TIME ZONE 'UTC')
        AND "receivedAt">(now() AT TIME ZONE 'UTC')-interval '24 hours'
      ORDER BY "dueAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING *`;
  return jobs[0];
}
