import { photoDelivery } from "./astra-photo-delivery";
import { applyPhotoFilter } from "./astra-sent-photos";
import { renderBundle } from "./astra-bundle";
import { inquiryDigest } from "./astra-sales-context";
import { refreshResolution } from "./astra-sales-resolution";
import { quotedDraft } from "./astra-product-delivery";
import { socialConversationHistory } from "./social-inbox-history";
import { withinBudget } from "./astra-shopping";
import { galleryVersion } from "./astra-policy";
import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { Prisma } from "@prisma/client";
import { currentProduct, quoteMatch, selectMedia } from "./astra-media";
import { galleryQuery } from "./astra-gallery";
import { currentOptions } from "./astra-catalog-retrieval";
import { quoteOptions } from "./astra-product-quote";
import type { Evidence } from "./astra-policy";
import { currentPolicy } from "./astra-policy-store";
import { prisma } from "@/lib/prisma";
import { draftServices } from "@/lib/whatsapp-draft";
import { latestCustomer, localSentPhotos, messengerPhotoHistory, queueDrafts, reviewThread, type DraftTarget } from "@/lib/astra-review";

const input = z.object({
  channel: z.enum(["WHATSAPP", "WEB", "MESSENGER"]),
  conversationId: z.string().trim().min(1).max(191),
  messageId: z.string().trim().min(1).max(191),
  retry: z.boolean().optional(),
  regenerate: z.boolean().optional(),
}).strict().refine(data => !(data.regenerate && data.retry));

const limiter = createSuperBotRateLimiter({ perClientLimit: 120, globalLimit: 900 });
const regenerationLimiter = createSuperBotRateLimiter({ perClientLimit: 12, globalLimit: 90 });

function respond(body: object, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

type Viewer = { userId: string; role: string };

async function mayRead(target: DraftTarget, session: Viewer, regenerate = false) {
  const { channel, conversationId } = target;
  if (channel === "MESSENGER") {
    if (!/^\d{1,30}$/.test(conversationId)) return false;
    try { await requireSocialQueueAccess(session, "messenger", conversationId); }
    catch { return false; }
    return true;
  }
  const owner = session.role === "ADMIN";
  return !!await prisma.conversation.findFirst({
    where: { id: conversationId, channel, ...(regenerate && channel === "WEB"
      ? { assignedUserId: session.userId, botEnabled: false } : owner ? {} : { assignedUserId: session.userId }) },
    select: { id: true },
  });
}

export async function readDraft(request: Request, legacyWhatsAppId?: string) {
  const session = await getMessageCenterSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase() ||
    !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return respond({ error: "No autorizado." }, 403);
  }
  if (!limiter.check(session.userId).allowed) return respond({ error: "Espera un momento para continuar." }, 429);
  const body = await request.json().catch(() => null);
  const parsed = input.safeParse(legacyWhatsAppId ?
    { channel: "WHATSAPP", conversationId: legacyWhatsAppId, messageId: body?.messageId } : body);
  if (!parsed.success) return respond({ error: "Solicitud inválida." }, 400);
  return draftResponse(parsed.data, session);
}

export async function draftResponse({ retry, regenerate, ...target }: z.infer<typeof input>, session: Viewer) {
  const unavailable = () => respond({ error: "Conversación no disponible." }, 404);
  const pending = () => respond({ pending: true }, 202);
  try {
    if (!await mayRead(target, session, regenerate)) return unavailable();
    const policy = await currentPolicy(target.channel);
    if (!policy.config.enabled || !await draftServices.enabled()) return respond({ error: "Las sugerencias están en pausa." }, 503);
    const cached = await prisma.astraDraft.findUnique({ where: { channel_conversationId_messageId: target } });
    const phase = cached?.state.replace(/^manual-/, "");
    if (phase === "checkout" || await prisma.astraProof.findFirst({where:target,select:{id:true}}))
      return respond({stale:true},409);
    const manual = cached?.state.startsWith("manual-");
    const inProgress = phase === "pending" || phase === "running";
    if (inProgress && (!regenerate || manual)) return pending();
    if (regenerate && !regenerationLimiter.check(session.userId).allowed) {
      return respond({ error: "Espera un momento antes de regenerar otra sugerencia." }, 429);
    }

    const receipts = messengerPhotoHistory();
    const thread = await reviewThread(target, policy.config.history, receipts.observe);
    const latest = latestCustomer(thread, target.messageId);
    if (!latest) return respond({ stale: true, error: "El mensaje cambió o venció la ventana de 24 horas." }, 409);
    if (!await mayRead(target, session, regenerate)) return unavailable();
    if (!cached) {
      // A draft requested by an assigned operator must never enter the automatic delivery queue.
      const privateDraft = regenerate || (target.channel === "WEB" && await mayRead(target, session, true));
      await queueDrafts([{ ...target, receivedAt: latest.createdAt }], privateDraft);
      return pending();
    }
    if (phase === "stale" || phase === "review" || phase === "paused" || phase === "failed") {
      if (regenerate || (retry && phase === "failed" && cached.attempts < 4)) {
        await prisma.astraDraft.updateMany({
          where:{...target,state:cached.state,dueAt:cached.dueAt,attempts:cached.attempts},
          data:{state:"manual-pending",dueAt:new Date(),attempts:regenerate ? 0 : cached.attempts,text:null,evidence:Prisma.DbNull},
        });
        return pending();
      }
      if (phase === "stale") return respond({error:"El borrador anterior venció. Regenera con el último mensaje."},409);
      if (phase === "review") return respond({error:"La consulta requiere revisión. Puedes regenerar el borrador."},422);
      if (phase === "paused") return respond({error:"La generación se pausó. Revisa el estado del canal."},503);
      return respond({error:"No se pudo preparar la sugerencia.",retryable:cached.attempts<4},503);
    }
    // The adviser may already be typing when background discovery starts.
    // Supersede an automatic job, or only the specific manual result we read.
    if (regenerate && (inProgress || phase === "ready")) {
      await prisma.astraDraft.updateMany({
        where: { ...target, ...(manual && cached ? { state: cached.state, dueAt: cached.dueAt }
          : { state: { in: ["pending", "running", "ready"] } }) },
        data: { state: "manual-pending", dueAt: new Date(), attempts: 0, text: null, evidence: Prisma.DbNull },
      });
      return pending();
    }
    const medium = selectMedia(latest, thread?.slice(1) ?? [], policy.config, target.channel)?.media.kind;
    const evidence = cached.evidence as Evidence | null;
    const needsAnalysis = medium && medium !== "multiple" && !evidence?.medium;
    // Older text drafts lack the product id required to verify and attach a photo.
    const legacyProduct = !medium && !evidence?.medium && evidence?.products.length === 1 && !evidence.products[0].id;
    const legacyList = evidence && evidence.products.length > 1 && evidence.comparison === undefined;
    const legacyPhotos = policy.config.allProductPhotos && policy.config.matchPhoto && (!evidence?.photoPolicy || evidence.galleryVersion !== galleryVersion) &&
      !medium && !evidence?.medium && (!!evidence?.products.length || !!galleryQuery(latest.content));
    const changed = (evidence?.bundle?.expires ?? Infinity) <= Date.now() ||
      evidence?.batchDigest !== inquiryDigest(thread??[],policy.config.history,evidence);
    const pendingState = manual || regenerate ? "manual-pending" : "pending";
    if (cached.policyRevision !== policy.revision || (phase === "ready" &&
      (!evidence || changed || needsAnalysis || legacyProduct || legacyList || legacyPhotos))) {
      await prisma.astraDraft.updateMany({
        where: { ...target, policyRevision: cached.policyRevision, state: cached.state, dueAt: cached.dueAt },
        data: { state: pendingState, dueAt: new Date(), attempts: 0, text: null, evidence: Prisma.DbNull },
      });
      return pending();
    }
    if (phase === "ready" && cached.text) {
      // Refresh stock and prices first. Recheck confirmed local deliveries
      // before preview and again before the operator approves sending.
      const preview = async (draft: { text: string; evidence: Evidence }) => {
        const fresh = draft.evidence;
        let visible = applyPhotoFilter(fresh);
        if (visible.photoIntent !== "request" && visible.products.some(p => p.photo)) {
          if (target.channel !== "MESSENGER") visible = (await localSentPhotos(target)).filter(fresh);
          else if (visible.quotedPhotos || visible.products.some(p => p.photo &&
              !evidence?.products.some(old => old.code === p.code && old.photo === p.photo))) {
            const sent = await receipts.load(visible, cursor =>
              socialConversationHistory("messenger", target.conversationId, cursor, true));
            visible = sent.filter(fresh);
          }
        }
        if (!await mayRead(target, session)) return unavailable();
        return respond({ ...photoDelivery(draft.text, visible, policy.config), revision: cached.policyRevision }, 200);
      };
      if(evidence?.resolution){
        const result=await refreshResolution(evidence,policy.config);
        return result ? await preview(result) : respond({error:"Verifica la disponibilidad y la presentación del producto."},422);
      }
      if (evidence?.bundle) {
        const cards = await currentOptions(evidence.products);
        const result = renderBundle(cards,evidence,policy.config);
        if (result.status !== 200) return respond({ error: "Cambió la cotización. Revisa las fichas y el stock." },422);
        return await preview(result);
      }
      if (evidence?.comparison) {
        const cards = await currentOptions(evidence.products);
        if (cards.some(c => !withinBudget(c.unitPriceValue, evidence.shopping)) || cards.length < 2 || cards.length !== evidence.products.length || (!evidence.gallery && cards.length > policy.config.products)) {
          return respond({ error: "Cambió la disponibilidad de los modelos. Revisa el catálogo antes de cotizar." }, 422);
        }
        return await preview(quoteOptions(cards, evidence, policy.config));
      }
      if (evidence?.recognized) {
        const item = evidence.products[0];
        const product = item?.id && await currentProduct(item.code, item.id);
        if (!product || !withinBudget(product.unitPriceValue, evidence.shopping)) return respond({ error: "La ficha o el precio cambiaron. Revisa el catálogo antes de cotizar." }, 422);
        return await preview(quoteMatch(product, evidence, policy.config));
      }
      if (evidence) {
        const fresh = await quotedDraft(evidence, cached.text, policy.config);
        return fresh ? await preview({ text: cached.text, evidence: fresh })
          : respond({ error: "Cambió la ficha o el stock. Regenera la sugerencia antes de cotizar." }, 422);
      }
      return unavailable();
    }
    return respond({ error: "No se pudo preparar la sugerencia.", retryable: cached.attempts < 4 }, 503);
  } catch {
    return respond({ error: "No se pudo consultar el borrador.", retryable: true }, 503);
  }
}
