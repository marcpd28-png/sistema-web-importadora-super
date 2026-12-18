import { createHash } from "node:crypto";
import type { AstraDraft } from "@prisma/client";
import { prisma } from "./prisma";
import { batchDigest, unanswered } from "./astra-conversation";
import { currentPolicy } from "./astra-policy-store";
import { words, type Policy, type Evidence } from "./astra-policy";
import { currentOptions } from "./astra-catalog-retrieval";
import { renderBundle, serviceText } from "./astra-bundle";
import { quoteMatch } from "./astra-product-quote";
import { photoDelivery } from "./astra-photo-delivery";
import { reviewThread, type DraftTarget } from "./astra-review";
import { draftServices, type Turn } from "./whatsapp-draft";
import { lockWebChat } from "./web-chat";
import { socialConversation, socialRequest, type SocialMessage } from "./social-inbox";
import { saveSocialAuthor } from "./social-message-authors";
import { catalogInstructions } from "./web-assistant-shortcuts";

type Key = Pick<AstraDraft, "channel" | "conversationId" | "messageId">;
const keyOf = ({ channel, conversationId, messageId }: Key) => ({ channel, conversationId, messageId });
const ageLimit = 120_000;
export const autoChannel = (channel: string): channel is "WEB" | "MESSENGER" =>
  channel === "WEB" || channel === "MESSENGER";
export function currentBatch(
  job: Key,
  turns: Turn[] | null,
  enabledFrom: Date,
  ev: Evidence,
  history: number,
  now = Date.now(),
) {
  const last = turns?.[0];
  if (
    !autoChannel(job.channel) ||
    !last ||
    last.id !== job.messageId ||
    last.senderType !== "CUSTOMER" ||
    last.direction !== "INBOUND" ||
    last.status === "deleted" ||
    last.status === "failed" ||
    last.media ||
    !(now - last.createdAt.getTime() >= 5000 && now - last.createdAt.getTime() < ageLimit)
  )
    return;
  const pending = unanswered(turns!.slice(1), history, last);
  const batch = [...pending, last];
  if (
    batch.some((t) => t.createdAt < enabledFrom || t.content.startsWith("El cliente compartió ")) ||
    batchDigest(batch) !== ev.batchDigest
  )
    return;
  // When a batch is larger than the analysis window, leave it intact for review.
  const before = turns![batch.length];
  if (before?.direction === "INBOUND" && last.createdAt.getTime() - before.createdAt.getTime() < ageLimit) return;
  const raw = batch.map((t) => t.content).join(" ");
  const query = words(raw);
  if (
    !query ||
    /\b(?:asesor[a]?s?|persona|humano|reclamo|pague|pagado|pedido|voucher|comprobante|transferencia|deposito|tarjeta|devolucion|reembolso|cancelar|denuncia|estafa|dni|ruc|ya compre|ya pague|yapee|plin|garantia aprobada)\b/.test(
      query,
    ) ||
    /\d{8,}|@[\w.-]+|https?:\/\//i.test(raw)
  )
    return;
  return raw;
}

// Never forward a generated draft verbatim. Only deterministic templates or
// offers re-rendered from the live inventory can enter the delivery queue.
export async function verifiedText(ev: Evidence, p: Policy, raw: string, now = Date.now()) {
  if (
    !p.enabled ||
    ev.medium ||
    ev.photoIntent === "request" ||
    ev.products.length > 12 ||
    p.rules.some((r) => (" " + words(raw) + " ").includes(" " + words(r.phrase) + " "))
  )
    return;
  const query = words(raw)
    .replace(/^(?:hola|buenos dias|buenas tardes|buenas noches|buenas) /, "")
    .replace(/ (?:por favor|porfa|gracias)$/, "");
  if (!ev.bundle && !ev.products.length) {
    if (/^(?:hola|hol[a]+|buenos dias|buenas(?: tardes| noches)?|buen dia)$/.test(query))
      return p.greeting || "¡Hola! Soy Astra. ¿Qué producto o información buscas?";
    const topic =
      /^(?:que horario tienen|horarios?|horario de atencion|a que hora abren|a que hora cierran|cual es (?:el|su) horario)$/.test(
        query,
      )
        ? "hours"
        : /^(?:donde estan|donde se ubican|donde queda (?:la|su) tienda|ubicacion|direccion|direccion de (?:la|su) tienda)$/.test(
              query,
            )
          ? "location"
          : /^(?:(?:hacen|realizan|tienen) )?envios?$/.test(query)
            ? "shipping"
            : undefined;
    if (topic) {
      const body = await serviceText(topic, draftServices, p);
      if (body && !body.startsWith("Necesito ")) return body;
      return;
    }
  }
  if (
    ev.catalogRequested &&
    p.catalog !== "advisor" &&
    /^(?:(?:hola|buenos dias|buenas tardes|por favor|me pueden? (?:enviar|pasar|mandar)|enviame|mandame|pasame|quisiera|quiero|tienen|ver|el|su|un|catalogos?|gracias|porfa) *)+$/.test(
      words(raw),
    )
  )
    return catalogInstructions;
  if (ev.bundle) {
    const b = ev.bundle;
    if (
      (b.expires ?? Infinity) <= now ||
      b.topics.some(
        (t) => !["catalog", "hours", "location", "shipping", "discount", "purchase", "gift", "returns"].includes(t),
      ) ||
      (b.topics.includes("catalog") && p.catalog === "advisor") ||
      b.lines.some((l) => l.details.some((d) => !d.id))
    )
      return;
    if (b.topics.includes("returns") && (b.topics.length !== 1 || b.lines.length)) return;
    const cards = await currentOptions(ev.products);
    const result = renderBundle(cards, ev, p);
    if (result.status !== 200) return;
    const body = photoDelivery(result.text, result.evidence).text;
    if (
      body.length > 1000 ||
      /asesora|revisar la consulta adicional|aprobad[ao]|confirmamos (?:el|tu) (?:pago|pedido)|pendiente de verificar/i.test(
        body,
      )
    )
      return;
    return body;
  }
  if (
    ev.products.length === 1 &&
    (!ev.focus || ["price", "stock"].includes(ev.focus.topic)) &&
    !ev.comparison &&
    /^(?:(?:hola|precio|del|de|codigo|el|modelo|es|cuanto cuesta|stock|hay|por favor) *)*[a-z]{1,6} ?\d{2,6}[a-z]?$/.test(
      words(raw),
    )
  ) {
    const [card] = await currentOptions(ev.products);
    if (card && (" " + words(raw) + " ").endsWith(" " + words(card.code) + " ") && !/[\r\n]|https?:|www\./i.test(card.name) && card.unitPriceValue>1) {
      // Only text is delivered. A conflicting price printed on an old image is never sent.
      return quoteMatch(card, { ...ev, shopping: {query:card.code,specific:true} }, p).text;
    }
  }
}

export const deliveryIO = {
  enabled: draftServices.enabled,
  read: reviewThread,
  policy: currentPolicy,
  conversation: socialConversation,
  async post(conversationId: string, inboxId: string, text: string, id: string) {
    return socialRequest<SocialMessage>("/conversations/" + conversationId + "/messages", { inboxId, text }, id);
  },
  author: saveSocialAuthor,
};
export async function dispatchVerified(job: AstraDraft, io = deliveryIO) {
  const { channel, conversationId, messageId } = job;
  if (
    !autoChannel(channel) ||
    job.state !== "ready" ||
    !job.evidence ||
    Date.now() - job.receivedAt.getTime() >= ageLimit
  )
    return;
  const key = keyOf(job);
  const target: DraftTarget = { channel, conversationId, messageId };
  const where = { channel_conversationId_messageId: key };
  const control = await prisma.astraDeliveryChannel.findUnique({ where: { channel } });
  const since = control?.enabledFrom;
  if (!since || job.receivedAt < since || Date.now() - job.receivedAt.getTime() < 5000) return;
  const ev = job.evidence as unknown as Evidence;
  if (!ev.batchDigest) return;
  const claimed = await prisma.astraDispatch.createMany({
    data: [{ ...key, state: "checking", createdAt: new Date() }],
    skipDuplicates: true,
  });
  if (!claimed.count) return;
  let status = "review";
  try {
    const policy = await io.policy(channel);
    if (!policy.config.enabled || policy.revision !== job.policyRevision || !(await io.enabled())) return;
    const check = async () =>
      currentBatch(key, await io.read(target, policy.config.history), since, ev, policy.config.history);
    const raw = await check();
    if (!raw) return;
    const text = await verifiedText(ev, policy.config, raw);
    if (!text || text.length > 1000 || !(await io.enabled())) return;
    const id = "astra-" + createHash("sha256").update(JSON.stringify(key)).digest("hex");
    if (channel === "WEB") {
      const sent = await prisma.$transaction(async (tx) => {
        const state = await lockWebChat(tx, conversationId);
        if (!state?.botEnabled || state.assignedUserId || state.status !== "REQUIERE_ASESOR") return false;
        const last = await tx.chatMessage.findFirst({
          where: { conversationId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        if (
          !last ||
          last.id !== messageId ||
          last.direction !== "INBOUND" ||
          last.senderType !== "CUSTOMER" ||
          last.messageType !== "TEXT" ||
          last.status === "deleted" ||
          !messageId.startsWith("shop:")
        )
          return false;
        const active = await tx.astraDeliveryChannel.findUnique({ where: { channel } });
        if (active?.enabledFrom?.getTime() !== since.getTime() || Date.now() - last.createdAt.getTime() >= ageLimit)
          return false;
        const revision = await tx.astraPolicy.findFirst({ where: { channel }, orderBy: { revision: "desc" } });
        if (revision && revision.revision !== policy.revision) return false;
        const createdAt = new Date();
        await tx.chatMessage.create({
          data: {
            id,
            externalMessageId: id,
            conversationId,
            createdAt,
            messageType: "TEXT",
            direction: "OUTBOUND",
            senderType: "BOT",
            status: "sent",
            content: text,
            metadata: { astra: true },
          },
        });
        await tx.conversation.update({
          where: { id: conversationId },
          data: { status: "ESPERANDO_CLIENTE", lastMessageAt: createdAt, unreadCount: 0 },
        });
        await tx.astraDispatch.update({ where, data: { state: "sent" } });
        return true;
      });
      if (sent) status = "sent";
      return;
    }
    if (channel !== "MESSENGER" || !/^\d+$/.test(conversationId)) return;
    if ((await io.policy(channel)).revision !== policy.revision || !(await check())) return;
    const { conversation, inbox } = await io.conversation(conversationId, "messenger");
    const recent = conversation.messages
      ?.filter((m) => m.contactInboxId === inbox.id && !m.deletedAt)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    if (
      conversation.id !== conversationId ||
      conversation.botEnabled !== true ||
      conversation.archivedAt ||
      conversation.assignedUserId ||
      inbox.channel !== "messenger" ||
      !inbox.inboxId ||
      recent?.messageType !== "incoming" ||
      recent.id !== messageId ||
      recent.sendError ||
      !inbox.lastIncomingMessageAt ||
      !(Math.abs(Date.now() - Date.parse(inbox.lastIncomingMessageAt)) < ageLimit)
    )
      return;
    const active = await prisma.astraDeliveryChannel.findUnique({ where: { channel } });
    if (
      active?.enabledFrom?.getTime() !== since.getTime() ||
      !(await io.enabled()) ||
      (ev.bundle?.expires ?? Infinity) <= Date.now()
    )
      return;
    // Persist BEFORE the provider call. Never retry an ambiguous acceptance.
    await prisma.astraDispatch.update({ where, data: { state: "sending" } });
    status = "unknown";
    const reply = await io.post(conversationId, inbox.inboxId, text, id);
    if (!reply?.id || reply.sendError) return;
    status = "accepted";
    await io.author("messenger", conversationId, reply.id, "Astra");
  } finally {
    if (status !== "sent") await prisma.astraDispatch.update({ where, data: { state: status } });
    if (channel === "WEB" && status === "review") {
      await prisma.conversation.updateMany({
        where: {
          channel,
          id: conversationId,
          assignedUserId: null,
          botEnabled: true,
          status: "REQUIERE_ASESOR",
          lastMessageAt: job.receivedAt,
        },
        data: { botEnabled: false },
      });
    }
  }
}

export async function dispatchLoop() {
  if (!(await deliveryIO.enabled())) return;
  const jobs = await prisma.$queryRaw<AstraDraft[]>`
    SELECT a.* FROM "AstraDraft" a JOIN "AstraDeliveryChannel" c ON c.channel=a.channel
    LEFT JOIN "AstraDispatch" d ON d.channel=a.channel AND d."conversationId"=a."conversationId" AND d."messageId"=a."messageId"
    WHERE a.channel IN ('WEB','MESSENGER') AND d.channel IS NULL AND a.state='ready'
      AND a."receivedAt">=c."enabledFrom" AND a."receivedAt" BETWEEN (now() AT TIME ZONE 'UTC') - interval '120 seconds'
        AND (now() AT TIME ZONE 'UTC') - interval '5 seconds'
    ORDER BY a."receivedAt" DESC LIMIT 6`;
  const results = await Promise.allSettled(jobs.map((j) => dispatchVerified(j)));
  if (results.some((r) => r.status === "rejected"))
    console.warn("[astra] No se pudo verificar una respuesta automática.");
}
