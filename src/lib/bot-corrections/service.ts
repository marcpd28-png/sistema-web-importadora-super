import { createHash } from "node:crypto";
import { Prisma, type SuperBotCorrection } from "@prisma/client";
import { prisma } from "../prisma";
import { normalizeProductQuery } from "../catalog-query";
import { parseSocialChannel, SocialInboxError, type SocialChannel } from "../social-inbox";
import type { ShopAssistantReply } from "../shop-assistant-types";
import {
  attachmentFallbackText, parseSimulatorImageDataUrl, simulatorImageMatchFallbackText,
  SIMULATOR_IMAGE_MAX_BYTES, unreadableImagePriceText,
} from "../super-bot-simulator-image-match";
import { fetchFilesystemAttachment } from "../social-storage";
import { failureType, historicalFailures, incidentId, readConversation } from "./history";
import { confirmation, photoKey, proposeCorrection } from "./proposal";
import { selected } from "../astra-options";
import { LIKE_KEY, MESSENGER_LIKE, PET_KEY, PET_QUESTION, normalizeSticker, petDecision, recentPetRequest, type MessengerTurn } from "./messenger-pet";
import { FAN_CODE, FAN_KEY, FAN_RULE, fanDecision, fanProposal } from "./messenger-fan";
import { ICE_CODE, ICE_KEY, ICE_RULE, extendHistory, iceDecision, iceProposal, iceSelection } from "./messenger-order";

type PhotoRequest = {
  channel: SocialChannel;
  conversationId: string;
  imageMessageIds?: string[];
  imageDataUrl?: string;
  attachmentCount?: number;
};

function imageDigest(input: PhotoRequest) {
  if (!input.imageDataUrl || input.attachmentCount !== 1 || input.imageMessageIds?.length !== 1) return null;
  const image = parseSimulatorImageDataUrl(input.imageDataUrl);
  return image ? createHash("sha256").update(image.bytes).digest("hex") : null;
}

function originalText(type: string) {
  if (type === "attachment") return attachmentFallbackText;
  if (type === "unreadable") return unreadableImagePriceText;
  return simulatorImageMatchFallbackText(type === "unavailable" ? "unavailable" : "unmatched");
}

function loadCatalogIdentities() {
  return prisma.product.findMany({ select: {
    id: true, code: true, name: true, brand: true, category: true, externalCode: true,
    isVisible: true, stockUnits: true, unitPrice: true,
  } });
}

async function activeRule(activeKey: string) {
  return prisma.superBotCorrection.findUnique({ where: { activeKey, status: "ACCEPTED" } });
}

async function messengerImageHash(input: MessengerTurn) {
  if (input.attachmentCount !== 1 || (input.imageMessageIds?.length ?? 0) > 1) return null;
  if (input.imageDataUrl) {
    const image = parseSimulatorImageDataUrl(input.imageDataUrl);
    return image ? createHash("sha256").update(image.bytes).digest("hex") : null;
  }
  // Some bridge versions provide only a message reference. Resolve that
  // exact incoming file in the same inbox, never the latest unrelated photo.
  if (!input.conversationId || !/^\d+$/.test(input.conversationId) || input.imageMessageIds?.length !== 1) return null;
  const target = incidentId("messenger", input.conversationId, input.imageMessageIds[0]);
  const { originalUrl } = await readConversation("messenger", input.conversationId, 4000, target);
  return originalUrl ? historicalDigest(originalUrl) : null;
}

function currentItem(code: string) {
  return prisma.product.findUnique({ where: { code }, select: {
    id: true, code: true, name: true, isVisible: true, stockUnits: true,
    unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
  } });
}

export async function messengerDecision(input: MessengerTurn, policy?:import("../astra-policy").Policy) {
  const hash = normalizeSticker(await messengerImageHash(input));
  // An explicit selection takes precedence over the generic thumbs-up reply.
  const followUp = selected(policy,"ice") ? null : await iceDecision(input, hash, async () => {
    const rule = await activeRule(ICE_KEY);
    if (rule?.channel !== "messenger" || rule.rule !== ICE_RULE || !rule.productId || rule.productCode !== ICE_CODE) return null;
    return { productId: rule.productId, row: await currentItem(ICE_CODE) };
  }, async history => {
    if (!input.conversationId || !/^\d+$/.test(input.conversationId)) return history;
    const target = input.imageMessageIds?.[0] && incidentId("messenger", input.conversationId, input.imageMessageIds[0]);
    const full = await readConversation("messenger", input.conversationId, 4000, target);
    return extendHistory(history, full.messages, target);
  }).catch(() => null);
  if (followUp) return followUp;
  const reaction = selected(policy,"pet") ? null : await petDecision(input, async () => {
    const rule = await activeRule(PET_KEY);
    return rule?.channel === "messenger" && rule.preview === PET_QUESTION && !rule.productId;
  }, async () => hash === MESSENGER_LIKE);
  if (reaction) return reaction;
  if (hash === MESSENGER_LIKE) {
    if (!await activeRule(LIKE_KEY)) return null;
    return input.message ? "strip" as const : "acknowledge" as const;
  }
  if(selected(policy,"tower"))return null;
  return fanDecision(input, hash, async () => {
    const rule = await activeRule(FAN_KEY);
    if (rule?.channel !== "messenger" || rule.rule !== FAN_RULE || !rule.imageHash ||
        !rule.productId || rule.productCode !== FAN_CODE || (hash && hash !== rule.imageHash)) return null;
    const row = await currentItem(FAN_CODE);
    return row ? { row, productId: rule.productId, imageHash: rule.imageHash } : null;
  });
}

// Only the trusted bridge can supply the previous outgoing turn. Never parse a
// SKU out of customer prose or take an affirmative reply as an order.
export async function confirmedCorrectionCode(channel: SocialChannel, message: string, last?: { role: string; text: string }) {
  if (last?.role !== "assistant" || !last.text.startsWith("¿Te refieres a ") ||
      !/^(?:si|si ese|si esa|ese mismo|esa misma|correcto|exacto)$/.test(normalizeProductQuery(message))) return null;
  const rule = await prisma.superBotCorrection.findFirst({
    where: { channel, status: "ACCEPTED", preview: last.text, productId: { not: null } },
    select: { productId: true, productCode: true },
  });
  if (!rule?.productId) return null;
  const current = await prisma.product.findUnique({
    where: { id: rule.productId }, select: { id: true, code: true, name: true, isVisible: true, unitPrice: true },
  });
  return current?.isVisible && Number(current.unitPrice) > 0 && current.code === rule.productCode &&
    confirmation([current]) === last.text ? current.code : null;
}

// Run only on an actual photo fallback, inside the existing idempotent event.
// No raw messages or attachment URLs go into the learning table or the model.
export async function reviewPhotoFailure(input: PhotoRequest, original: ShopAssistantReply): Promise<ShopAssistantReply> {
  const type = failureType(original.text);
  if (!type || !/^\d{1,80}$/.test(input.conversationId)) return original;
  const { channel, conversationId } = input;
  const refs = input.imageMessageIds?.map(source => incidentId(channel, conversationId, source)) ?? [];
  const imageHash = imageDigest(input);
  const record = (id: string) => prisma.superBotCorrection.createMany({
    data: [{ id, channel, conversationId, original: type, imageHash }], skipDuplicates: true,
  });
  try {
    const { messages, botEnabled } = await readConversation(channel, conversationId, 5_000);
    const latest = messages.findLast(m => m.role === "user");
    const photo = refs.length
      ? messages.findLast(m => m.role === "user" && m.image && refs.includes(m.id))
      : latest?.image ? latest : null;
    if (!photo || !botEnabled) return original;
    const [rows, learned] = await Promise.all([
      loadCatalogIdentities(), imageHash ? activeRule(photoKey(channel, imageHash)) : null,
    ]);
    const proposal = proposeCorrection({ id: photo.id, channel, imageHash }, messages, rows, learned);
    if (proposal && messages.at(-1)?.id === photo.id && refs.length <= 1 && (input.attachmentCount ?? 1) <= 1) {
      const active = await activeRule(proposal.key);
      // A double check also fences revocation during a slow catalog lookup.
      if (active && active.preview === proposal.preview && active.id !== photo.id) {
        return { text: proposal.preview, prelude: original.prelude, meta: { intent: "image-clarification", usedOllama: false } };
      }
    }
    await record(photo.id);
  } catch {
    // An unavailable review dependency cannot break the commercial reply.
    // If the adapter identified a single event, leave it for a full retry.
    if (refs.length === 1 && type !== "attachment") await record(refs[0]).catch(() => undefined);
    console.warn("[SUPER_BOT_CORRECTION] No se completó la revisión automática.");
  }
  return original;
}

export async function scanConversation(channel: SocialChannel, conversationId: string) {
  const { messages } = await readConversation(channel, conversationId);
  const incidents = historicalFailures(messages);
  if (incidents.length) {
    await prisma.superBotCorrection.createMany({
      data: incidents.map(row => ({ ...row, channel, conversationId })), skipDuplicates: true,
    });
  }
  return { count: messages.length, found: incidents.length };
}

export async function listCorrections(status: string, offset: number, channel?: string, conversationId?: string) {
  const items = await prisma.superBotCorrection.findMany({
    where: { status, channel:channel ?? {in:["messenger","tiktok"]}, conversationId },
    select: { id: true, channel: true, createdAt: true, status: true, rule: true, preview: true, reviewedAt: true, original: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: 21,
  });
  return { items: items.slice(0, 20).map(row => ({ ...row, original: originalText(row.original) })), more: items.length > 20 };
}

// An operator who has inspected the original may propose an alternative.
// This parameter is server-only and is never read from the admin request.
type ReviewedFan = { taurusImageHash: string };

async function caseProposal(item: SuperBotCorrection, reviewed?: ReviewedFan) {
  const { messages, originalUrl } = await readConversation(parseSocialChannel(item.channel), item.conversationId, 30_000, item.id);
  if (reviewed) {
    const hash = item.channel === "messenger" && originalUrl ? await historicalDigest(originalUrl) : null;
    const fan = hash && hash !== MESSENGER_LIKE && hash === reviewed.taurusImageHash ? await currentItem(FAN_CODE) : null;
    const proposal = fan && hash && fanProposal(item.id, messages, hash, fan);
    if (!proposal) throw new SocialInboxError("Vuelve a verificar la foto, la conversación y el modelo alternativo.", 409);
    return proposal;
  }
  const prior = messages.slice(0, messages.findIndex(turn => turn.id === item.id));
  const ice = item.channel === "messenger" && iceSelection(prior);
  let imageHash = item.imageHash;
  if (item.channel === "messenger") {
    if (!imageHash && originalUrl && (item.original === "unmatched" || ice || recentPetRequest(prior))) {
      imageHash = await historicalDigest(originalUrl);
    }
    imageHash = normalizeSticker(imageHash);
  }
  if (ice && imageHash === MESSENGER_LIKE) {
    const machine = await currentItem(ICE_CODE);
    const order = machine && iceProposal(item.id, messages, machine);
    if (order) return order;
    // A sticker without a complete selection can still be reviewed below.
  }
  const rows = await loadCatalogIdentities();
  let proposal = proposeCorrection({ ...item, imageHash }, messages, rows);
  if (proposal?.canRecoverImage && originalUrl) {
    imageHash = await historicalDigest(originalUrl);
    if (imageHash) proposal = proposeCorrection({ ...item, imageHash }, messages, rows);
  }
  if (!proposal) throw new SocialInboxError("Ya no se encuentra la imagen original en este chat.", 409);
  return proposal;
}

// Only the private ChatbotX original can be compared to the bytes delivered
// by the channel. Never follow a customer link or use a thumbnail as evidence.
async function historicalDigest(value: string) {
  try {
    const url = new URL(value);
    if (url.origin !== "http://filesystem:9000" || !url.pathname.startsWith("/chatbotx/public/ws/") ||
        url.username || url.password || url.hash || /\\|(?:^|\/)\.\.?(?:\/|$)/.test(decodeURIComponent(url.pathname))) return null;
    const response = await fetchFilesystemAttachment(url, null, AbortSignal.timeout(6_000));
    const reader = response.body?.getReader();
    if (!reader) return null;
    try {
      const size = Number(response.headers.get("content-length"));
      if (response.status !== 200 || size > SIMULATOR_IMAGE_MAX_BYTES) return null;
      const hash = createHash("sha256");
      let length = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.length;
        if (length > SIMULATOR_IMAGE_MAX_BYTES) return null;
        hash.update(part.value);
      }
      return length && (!size || length === size) ? hash.digest("hex") : null;
    } finally { await reader.cancel().catch(() => undefined); }
  } catch { return null; }
}

async function pending(id: string) {
  const row = await prisma.superBotCorrection.findUnique({ where: { id, status: "PENDING",channel:{in:["messenger","tiktok"]} } });
  if (!row) throw new SocialInboxError("El caso ya se revisó o no está disponible.", 409);
  return row;
}

export async function previewCorrection(id: string, reviewed?: ReviewedFan) {
  const proposal = await caseProposal(await pending(id), reviewed);
  const { evidence, count, reason, rule, preview, revision } = proposal;
  return { evidence, count, reason, rule, preview, revision, alreadyActive: Boolean(await activeRule(proposal.key)) };
}

export async function decideCorrection(id: string, action: "accept" | "reject" | "revoke", userId: string, revision?: string, reviewed?: ReviewedFan) {
  let change: Prisma.SuperBotCorrectionUpdateManyMutationInput;
  if (action === "accept") {
    // Never accept client-supplied products, match keys or response text.
    const proposal = await caseProposal(await pending(id), reviewed);
    if (revision !== proposal.revision) throw new SocialInboxError("Cambió el chat o el catálogo. Vuelve a analizarlo antes de aceptar.", 409);
    const { key, rule, preview, productId, productCode } = proposal;
    change = { status: "ACCEPTED", activeKey: key, rule, preview, productId, productCode,
      ...(reviewed && key === FAN_KEY ? { imageHash: reviewed.taurusImageHash } : {}) };
  } else {
    change = { status: action === "reject" ? "REJECTED" : "REVOKED", activeKey: null };
  }
  try {
    await prisma.$transaction(async tx => {
      const result = await tx.superBotCorrection.updateMany({
        where: { id, channel:{in:["messenger","tiktok"]}, status: action === "revoke" ? "ACCEPTED" : "PENDING" },
        data: { ...change, reviewedAt: new Date(), reviewedBy: userId },
      });
      if (result.count !== 1) throw new SocialInboxError("Otra persona ya cambió esta decisión. Actualiza la lista.", 409);
      if (action === "revoke") await tx.botReplyRule.updateMany({
        where: { correctionId:id, enabled:true }, data:{enabled:false, revision:{increment:1}, updatedBy:userId},
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new SocialInboxError("Esta regla ya está activa.", 409);
    }
    throw error;
  }
}
