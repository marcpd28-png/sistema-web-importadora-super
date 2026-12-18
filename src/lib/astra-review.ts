import { galleryVersion } from "./astra-policy";
import { currentPolicy } from "./astra-policy-store";
import type { Evidence } from "./astra-policy";
import type { AstraDraft, ChatMessage } from "@prisma/client";
import { prisma } from "./prisma";
import { draftServices, whatsappDraft, type Turn } from "./whatsapp-draft";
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
  if (m.attachments.length > 1) return { kind: "multiple", id: "" };
  const kind = socialAttachmentKind(file);
  return kind === "image" || kind === "audio" ? { kind, id: file.id } : undefined;
}

export function messengerTurns(messages: SocialMessage[]): Turn[] {
  return messages.filter(m => !m.systemEvent && ["incoming", "outgoing"].includes(m.messageType))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id, "en", { numeric: true })).slice(0, 13)
    .map(m => ({
      id: m.id, createdAt: new Date(m.createdAt),
      direction: m.messageType === "incoming" ? "INBOUND" : "OUTBOUND",
      senderType: m.messageType === "incoming" ? "CUSTOMER" : "AGENT",
      messageType: "TEXT", status: m.deletedAt ? "deleted" : m.sendError ? "failed" : "sent",
      media: messengerMedia(m),
      content: m.text?.trim() || describeAttachment("un adjunto"),
    }));
}

export async function reviewThread(target: DraftTarget): Promise<Turn[] | null> {
  const { channel, conversationId } = target;
  if (channel === "MESSENGER") {
    const page = await socialConversationHistory("messenger", conversationId, null, true);
    return messengerTurns(page.data);
  }
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, channel, NOT: { contact: { is: { externalId: { startsWith: "SIMULATOR:" } } } } },
    select: { messages: {
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 13,
      select: { id: true, direction: true, senderType: true, messageType: true, content: true,
        status: true, createdAt: true, metadata: true },
    } },
  });
  if (!conversation) return null;
  return conversation.messages.map(m => {
    const meta = m.metadata as Record<string, unknown> | null;
    const label = media[m.messageType];
    const caption = m.content.trim();
    const imageCaption = ["IMAGE", "VIDEO"].includes(m.messageType) &&
      !["Imagen", "Video", "Sticker"].includes(caption) ? caption : "";
    return {
      ...m, messageType: "TEXT" as const,
      content: label ? imageCaption || describeAttachment(label) : caption,
      media: channel === "WHATSAPP" && m.direction === "INBOUND" && m.status !== "deleted" &&
        (m.messageType === "IMAGE" || m.messageType === "AUDIO") && caption !== "Sticker"
        ? { kind: m.messageType === "IMAGE" ? "image" as const : "audio" as const, id: m.id } : undefined,
      productContextCode: typeof meta?.productContextCode === "string" ? meta.productContextCode : undefined,
      contextCategorySlug: typeof meta?.contextCategorySlug === "string" ? meta.contextCategorySlug : undefined,
    };
  });
}

export function latestCustomer(turns: Turn[] | null, messageId: string) {
  const m = turns?.[0];
  if (!m || m.id !== messageId || m.senderType !== "CUSTOMER" || m.direction !== "INBOUND" ||
      m.status === "deleted" || !m.content.trim() || !(Date.now() - m.createdAt.getTime() < draftLifetime)) return null;
  return m;
}

// Background discovery and inbox requests race safely on this unique key.
// Only the worker can generate text. Neither side can deliver it to a customer.
export async function queueDrafts(rows: Array<DraftTarget & { receivedAt: Date }>) {
  if (!rows.length) return;
  await prisma.astraDraft.createMany({ data: rows, skipDuplicates: true });
}

export async function runDraft(job: AstraDraft) {
  const target: DraftTarget = {
    channel: job.channel as DraftTarget["channel"], conversationId: job.conversationId, messageId: job.messageId,
  };
  const where = { ...target, state: "running", attempts: job.attempts };
  let policyRevision = job.policyRevision;
  let evidence: Evidence | undefined;
  const finish = (state: string, text: string | null = null, delay = 0) =>
    prisma.astraDraft.updateMany({ where, data: { state, text, policyRevision, evidence: state === "ready" ? evidence : undefined, dueAt: new Date(Date.now() + delay) } });
  try {
    const policy = await currentPolicy(target.channel);
    policyRevision = policy.revision;
    if (!policy.config.enabled) return await finish("paused");
    const result = await whatsappDraft(target, { ...draftServices, readThread: () => reviewThread(target) },
      policy.config, value => { evidence = { comparison: false, ...value, photoPolicy: policy.config.allProductPhotos, galleryVersion }; });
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
    UPDATE "AstraDraft" SET state='running', attempts=attempts+1, "dueAt"=now()+interval '150 seconds'
    WHERE ("channel","conversationId","messageId") = (
      SELECT "channel","conversationId","messageId" FROM "AstraDraft"
      WHERE "state" IN ('pending','running') AND "dueAt"<=now()
        AND "receivedAt">now()-interval '24 hours'
      ORDER BY "dueAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING *`;
  return jobs[0];
}
