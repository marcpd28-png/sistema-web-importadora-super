import { turnTrace } from "./astra-turn-trace";
import { lockWebPhotoStock } from "./astra-sales-photos";
import {inactiveCodes} from "./astra-eligibility";
import {publicationId} from "./astra-publication";
import {learnedClosing} from "./astra-coaching";
import { createHash } from "node:crypto";
import type { AstraDraft } from "@prisma/client";
import { prisma } from "./prisma";
import { unanswered, validCustomer } from "./astra-conversation";
import {
  inquiryTurns,
  inquiryDigest,
  plainCustomer,
  catalogKind,
  catalogAnswer,
  modelQuestion,
  astraGreeting,
  isGreeting,
  reelQuestion,
  normalizeRequest,
  protectedInquiry,
  windowMs,
} from "./astra-sales-context";
import { catalogSearchSubject, refreshResolution } from "./astra-sales-resolution";
import { writtenTopic } from "./astra-sales-continuity";
import { orderContext } from "./astra-web-order";
import { prepareCatalogUpload, type CatalogUpload } from "./astra-catalog-upload";
import { photoIntent } from "./astra-photo-request";
import { quantityTarget } from "./astra-quantity-context";
import { startCommercial } from "./astra-commercial-memory";
import { matchesCode } from "./astra-gallery-filter";
import { deliveryPhotos, galleryCaptions, verifiedGallery } from "./astra-product-delivery";
import { whatsappDelivery } from "./astra-whatsapp-delivery";
import {photoSeries,renderSequence} from "./astra-photo-sequence";
import {receiptKey} from "./astra-collection";
import {alternativeText,questions,simplePhoto,supportThread} from "./astra-photo-guide";
import { clarification, delayedDelivery, serviceInquiry, quotationQuery } from "./astra-inquiry-routing";
import { currentPolicy } from "./astra-policy-store";
import { words, type Policy, type Evidence } from "./astra-policy";
import { currentOptions } from "./astra-catalog-retrieval";
import { renderBundle, serviceText } from "./astra-bundle";
import { quoteMatch } from "./astra-product-quote";
import { photoDelivery } from "./astra-photo-delivery";
import { reviewThread, type DraftTarget } from "./astra-review";
import { draftServices, type Turn } from "./whatsapp-draft";
import { lockWebChat } from "./web-chat";
import { galleryIntro } from "./web-catalog";
import { lessonStillActive } from "./astra-lesson-store";
import { viewsStillActive } from "./astra-product-views";
import { socialConversation, socialRequest, type SocialMessage } from "./social-inbox";
import { saveSocialAuthor } from "./social-message-authors";
import { locationQuestion,hoursQuestion } from "./astra-commerce";
import { catalogReferral } from "./astra-sale-order";
import { photoSubjectHint } from "./astra-photo-context";
import { unclearPhotoReasons, webPhotoPrice, webPhotoQuestion } from "./web-photo-price";
import { validPhotoSku } from "./astra-local-photo";
import { protectedPhoto } from "./astra-photo-guide";

type Key = Pick<AstraDraft, "channel" | "conversationId" | "messageId">;

// An unrecognized image or public post is evidence of neither a model nor
// a payment. Only ask for a label, never quote a draft or follow the URL.
export function missingReference(key:Key,turns:Turn[]|null,since:Date,ev:Evidence,p:Policy,now=Date.now()){
  const last=turns?.[0];
  if (key.channel==="WEB" && turns && last && last.id===key.messageId && validCustomer(last) &&
      p.enabled && p.images && p.matchPhoto && p.interpretNames && p.history && p.training?.behavior?.clarification!=="review" &&
      ev.medium==="image" && ev.writer==="Solicitud de aclaración" && !ev.products.length && !ev.resolution &&
      !ev.sequence && !ev.mediaQuote && !ev.photoGuide && !ev.bundle && !supportThread(turns) &&
      now- +last.createdAt>=5000 && now- +last.createdAt<ageLimit && inquiryDigest(turns,p.history,ev)===ev.batchDigest) {
    const [a,b,c] = turns;
    if (!b || !validCustomer(b) || b.createdAt<since || +a.createdAt- +b.createdAt>180000 ||
        (c?.direction==="INBOUND" && +a.createdAt- +c.createdAt<180000)) return;
    const image=a.media ? a : b, subject=a.media ? b : a;
    if (subject.media || !/^shop:photo-[a-f0-9]{64}:0$/.test(image.id) ||
        image.media?.kind!=="image" || image.media.id!==image.id || plainCustomer(image).trim() ||
        turns.slice(0,8).some(t=> +a.createdAt- +t.createdAt<windowMs &&
          (protectedPhoto(t.content) || protectedInquiry(t.content) || (t.senderType==="AGENT" && !t.astraReply))) ||
        matchRule(p,subject.content)) return;
    if(webPhotoPrice(turns,since) && unclearPhotoReasons.has(ev.reason))
      return "Para cotizar el producto de la foto, ¿puedes enviarme un acercamiento a la etiqueta o escribir la marca y el modelo?";
    return photoSubjectHint(subject.content);
  }
  if(key.channel!=="MESSENGER" || !turns || !last || last.id!==key.messageId || !validCustomer(last) ||
    !p.enabled || !p.images || !p.matchPhoto || !p.history || !p.interpretNames || p.training?.behavior?.clarification==="review" ||
    last.media || last.createdAt<since || now- +last.createdAt<5000 || now- +last.createdAt>=ageLimit ||
    ev.products.length || ev.sequence || ev.resolution || ev.photoGuide || ev.mediaQuote ||
    supportThread(turns) || inquiryDigest(turns,p.history,ev)!==ev.batchDigest ||
    p.rules.some(r=>(" "+words(last.content)+" ").includes(" "+words(r.phrase)+" ")))return;
  const recent=turns.slice(1,8).filter(t=>+last.createdAt- +t.createdAt<windowMs);
  if(recent.some(t=>protectedInquiry(plainCustomer(t)) || t.senderType==="AGENT" && !t.astraReply))return;
  if(!ev.medium && ev.reason==="Verificación de catálogo" && (ev.bundle?.expires??Infinity)>now &&
    !ev.bundle?.lines.length && !ev.bundle?.topics.length){
    const link=last.content.trim().match(/^([\s\S]{0,120}?)\s*(https:\/\/[^\s<>]+)$/);
    if(!link || !publicationId(link[2]) || recent[0]?.direction==="INBOUND")return;
    const q=normalizeRequest(link[1]);
    if(/^(?:cual es el precio|precio|cuanto cuesta|cuanto esta)$/.test(q))return reelQuestion;
    if(/^(?:queria saber cual era el )?precio del robot mascota emo con ia$/.test(q))
      return "¿Buscas el robot EMO1 u otra versión del video? Confírmame el modelo para cotizarte el correcto.";
    return;
  }
  if(ev.medium!=="image" || ev.reason!=="Análisis visual no disponible" || ev.writer!=="Solicitud de aclaración")return;
  const q=normalizeRequest(last.content);
  if(!/^(?:precio(?: de ello| de esto| de esos dos modelos)?|tienen en stock|tienen stock|cuanto cuesta|esta disponible)$/.test(q))return;
  let count=0;
  for(const t of recent){
    if(t.direction!=="INBOUND")break;
    if(!validCustomer(t)||t.media?.kind!=="image"||!t.media.id||plainCustomer(t).trim()||
      t.createdAt<since || +last.createdAt- +t.createdAt>=ageLimit || ++count>3)return;
  }
  if(!count || count>p.history)return;
  return count===1 ? "¿Qué marca o código aparece en la etiqueta de la foto? Con ese dato te confirmo precio y stock." :
    "Recibí varias fotos. ¿Me indicas el modelo de cada una en el mismo orden? Así te cotizo cada producto por separado.";
}
const keyOf = ({ channel, conversationId, messageId }: Key) => ({ channel, conversationId, messageId });
const ageLimit = 120_000;
export const autoChannel = (channel: string): channel is "WEB" | "MESSENGER" | "WHATSAPP" =>
  channel === "WEB" || channel === "MESSENGER" || channel === "WHATSAPP";

function requestedCode(raw: string) {
  return /^(?:y )?(?:(?:precio|del|de|codigo|el|la|modelo|es|cuanto cuesta|stock|hay|tienen|tienes|me interesa) )*([a-z]{1,6} ?\d{2,6}[a-z]?(?: [a-z0-9]{1,12})?)$/
    .exec(normalizeRequest(raw))?.[1];
}

// Ignore only the specific photo Astra could not identify, once the customer
// answers that question with a single independently verifiable product code.
function answeredModelQuestion([last, question, image]: Turn[], ev: Evidence) {
  if (!question?.astraReply || question.direction !== "OUTBOUND" ||
      question.status === "deleted" || question.status === "failed" ||
      ![modelQuestion, reelQuestion, "No pude identificar el modelo con seguridad. ¿Qué código o marca aparece en la etiqueta?"].includes(question.content.trim()) ||
      image?.media?.kind !== "image" || !validCustomer(image) || protectedInquiry(plainCustomer(image)) ||
      ev.medium || ev.products.length !== 1 || !ev.recognized) return false;
  const code = requestedCode(last.content);
  return !!code && matchesCode(code, ev.products[0]);
}

export function currentBatch(
  job: Key,
  turns: Turn[] | null,
  enabledFrom: Date,
  ev: Evidence,
  history: number,
  now = Date.now(),
  salesSince?: Date,
) {
  if (job.channel === "WHATSAPP") {
    if (!salesSince) return;
    enabledFrom = new Date(Math.max(+enabledFrom, +salesSince));
  }
  const last = turns?.[0];
  if (
    (ev.lesson && ev.lesson.channel!==job.channel) ||
    !autoChannel(job.channel) ||
    !last ||
    last.id !== job.messageId ||
    last.senderType !== "CUSTOMER" ||
    last.direction !== "INBOUND" ||
    last.status === "deleted" ||
    last.status === "failed" ||
    (last.media && !ev.resolution?.visual && !ev.mediaQuote && !ev.photoGuide && !ev.sequence) ||
    !(now - last.createdAt.getTime() >= 5000 && now - last.createdAt.getTime() < ageLimit)
  )
    return;
  const pending = unanswered(turns!.slice(1), history, last);
  if(ev.sequence){
    const series=photoSeries(turns!);
    if(!history || !series || series.items.length!==ev.sequence.count ||
      (job.channel==="WEB" && series.items.some(t=>t.media?.id!==t.id || !/^shop:photo-[a-f0-9]{64}:0$/.test(t.id))) ||
      series.selected!==ev.sequence.selected || series.items.some(t=>t.createdAt<enabledFrom) ||
      supportThread(turns!) || inquiryDigest(turns!,history,ev)!==ev.batchDigest)return;
    return "serie de imagenes";
  }
  if (last.media?.kind==="image" && supportThread(turns!))return;
  if (ev.photoGuide){
    if((job.channel==="WEB" && (!/^shop:photo-[a-f0-9]{64}:0$/.test(last.id) || last.media?.id!==last.id)) || ev.medium!=="image" || last.media?.kind!=="image" ||
      last.media.id!==ev.photoGuide.attachmentId || last.createdAt<enabledFrom || pending.length ||
      !simplePhoto(last) || inquiryDigest(turns!,history,ev)!==ev.batchDigest ||
      (turns![1]?.direction==="INBOUND" && +last.createdAt- +turns![1].createdAt<ageLimit))return;
    return "consulta de foto "+ev.photoGuide.topic;
  }
  if (ev.mediaQuote) {
    const pair=job.channel==="WEB" && history && ev.medium==="image" ? webPhotoPrice(turns!,enabledFrom) : undefined;
    if(pair && pair.image.id===ev.mediaQuote.attachmentId && inquiryDigest(turns!,history,ev)===ev.batchDigest)
      return "precio "+ev.mediaQuote.code;
    const previous=turns![1];
    if ((job.channel==="WEB" && (last.media?.id!==last.id || !(ev.medium==="audio" ?
        /^shop:voice-[a-f0-9]{64}:0$/ : /^shop:photo-[a-f0-9]{64}:0$/).test(last.id))) || !last.media || last.media.kind!==ev.medium ||
      last.media.id!==ev.mediaQuote.attachmentId || pending.length || last.createdAt<enabledFrom ||
      (previous?.direction==="INBOUND" && +last.createdAt- +previous.createdAt<ageLimit) ||
      inquiryDigest(turns!,history,ev)!==ev.batchDigest || protectedInquiry(plainCustomer(last))) return;
    return "precio "+ev.mediaQuote.code;
  }
  if (ev.resolution?.type === "webOrder") {
    if (job.channel !== "WEB" || last.createdAt < enabledFrom || !ev.resolution.order ||
        inquiryDigest(turns!, history, ev) !== ev.batchDigest) return;
    const order = orderContext(job.conversationId, turns!, history);
    const expected = ev.resolution.order;
    if (!order || expected.conversationId !== job.conversationId || expected.messageId !== order.ref.messageId ||
        expected.number !== order.ref.number || expected.topic !== order.ref.topic || expected.explicit !== order.ref.explicit) return;
    return "Detalle del carrito web";
  }
  const batch = ev.resolution ? inquiryTurns(turns!, history) : [...pending, last];
  const written = ev.resolution?.writtenOnly;
  if (written && (job.channel !== "MESSENGER" || writtenTopic(batch) !== written ||
      ev.medium || ev.resolution?.visual || ev.photoIntent !== "avoid" || ev.products.some(t => t.photo) ||
      (written === "iceMaker"
        ? ev.resolution?.type !== "products" || ev.resolution.followUp !== "unreadablePhoto" || !ev.products.length
        : ev.resolution?.type !== "ask" || ev.resolution.guidance !== written || ev.products.length))) return;
  if (
    !batch.length ||
    batch.some(
      (t) =>
        t.createdAt < enabledFrom ||
        (!ev.resolution?.visual && (t.media || (t.content.startsWith("El cliente compartió ") &&
          !(written && t.unverifiedAttachment)))),
    ) ||
    inquiryDigest(turns!, history, ev) !== ev.batchDigest
  )
    return;
  // When a batch is larger than the analysis window, leave it intact for review.
  const before = turns![batch.length];
  if (before?.direction === "INBOUND" && last.createdAt.getTime() - before.createdAt.getTime() < ageLimit)
    return;
  if (
    !ev.resolution &&
    turns!
      .slice(0, history + 1)
      .some((t, i) => t.media && last.createdAt.getTime() - t.createdAt.getTime() < windowMs &&
        !(i === 2 && batch.length === 1 && answeredModelQuestion(turns!, ev))) &&
    !catalogKind(batch.map(plainCustomer).join(" "))
  )
    return;
  const unfiltered =
    batch.map(plainCustomer).join(" ").trim() ||
    (ev.resolution?.visual && ev.resolution.type === "dispatchFollowUp"
      ? "Adjunto del despacho"
      : ev.resolution?.visual && ev.resolution.groups.length
        ? "Precios de las fotos"
        : "");
  const raw = ev.resolution?.formal && ev.resolution.visual ? quotationQuery(unfiltered) : unfiltered;
  if (!raw) return;
  if (!batch.some((t) => t.media) && serviceInquiry(raw)) return raw;
  // The pending draft can span a whole day. For a fresh service question,
  // use the same 15-minute window as resolveSales, but only after checking
  // the full batch digest and excluding protected or ambiguous messages.
  if (!ev.resolution && !ev.medium && !ev.bundle && !ev.products.length && !protectedInquiry(raw) &&
      batch.some(t => last.createdAt.getTime() - t.createdAt.getTime() > windowMs)) {
    const recent = batch.filter(t => last.createdAt.getTime() - t.createdAt.getTime() <= windowMs);
    const service = recent.map(plainCustomer).join(" ").trim();
    if (service && serviceInquiry(service)) return service;
  }
  if (ev.resolution && protectedInquiry(raw)) return;
  const query = words(raw);
  if (
    !query ||
    /\b(?:asesor[a]?s?|persona|humano|reclamo|pague|pagado|pedido|voucher|comprobante|transferencia|deposito|tarjeta|devolucion|reembolso|cancelar|denuncia|estafa|dni|ruc|ya compre|ya pague|yapee|yapie|plinee|plinie|plin|garantia aprobada)\b/.test(
      query,
    ) ||
    /\d{8,}|@[\w.-]+|https?:\/\//i.test(raw)
  )
    return;
  return raw;
}

// Never forward a generated draft verbatim. Only deterministic templates or
// offers re-rendered from the live inventory can enter the delivery queue.
import {behavior,matchRule,verifiedRule} from "./astra-training";
export async function verifiedText(ev: Evidence, p: Policy, raw: string, now = Date.now()) {
  if(!p.enabled)return;
  const own=matchRule(p,raw);
  if(own){
    if(ev.medium||ev.products.length||ev.resolution||ev.bundle||protectedInquiry(raw)||
      ev.reason!=="Pregunta automática · "+own.phrase||ev.writer!=="Texto fijo")return;
    return verifiedRule(p,raw);
  }
  if(ev.products.some(x=>inactiveCodes.includes(x.code.toUpperCase()))) return;
  if(ev.lesson){
    if(!await lessonStillActive(ev,raw,p))return;
    return (await refreshResolution(ev,p))?.text;
  }
  if(ev.sequence){
    if(ev.medium!=="image" || ev.photoGuide || ev.mediaQuote || ev.resolution || raw!=="serie de imagenes")return;
    return renderSequence(ev,p);
  }
  if(ev.photoGuide){
    if((ev.photoGuide.topic==="view" || ev.photoGuide.topic==="variant") && (!p.multipleViews || ev.products.length))return;
    if(!p.images || ev.medium!=="image" || ev.products.length>1 || ev.mediaQuote || ev.resolution ||
      !Object.hasOwn(questions,ev.photoGuide.topic) || raw!=="consulta de foto "+ev.photoGuide.topic)return;
    if(ev.products.length){
      if(!p.interpretNames || behavior(p).alternatives==="ask" || ev.recognized!==false)return;
      const [item]=await currentOptions(ev.products);
      return item && alternativeText(ev.photoGuide.topic,item);
    }
    return questions[ev.photoGuide.topic];
  }
  if(ev.mediaQuote){
    const {code}=ev.mediaQuote;
    if(!ev.recognized || ev.products.length!==1 || ev.products[0].code!==code || !ev.products[0].id ||
       raw!=="precio "+code || !validPhotoSku(code) ||
       !(ev.medium==="audio"?p.voice:ev.medium==="image" && p.images))return;
    const [card]=await currentOptions(ev.products);
    if(!card || card.id!==ev.products[0].id || card.code!==code || card.stockUnits<1 ||
       !(card.unitPriceValue>1) || /[\r\n]|https?:|www\./i.test(card.name))return;
    if(ev.approvedViews && !await viewsStillActive(card,ev.approvedViews,p))return;
    return quoteMatch(card,{medium:ev.medium,products:[],writer:ev.writer,history:0,reason:ev.reason},p).text;
  }
  const info = !ev.resolution?.commercial && !ev.medium && serviceInquiry(raw, p);
  if (info) return info;
  if (ev.resolution) {
    if (protectedInquiry(raw)) return;
    if (ev.resolution.type === "delay" && !delayedDelivery(raw)) return;
    if (ev.resolution.type === "catalogSearch" && catalogSearchSubject(raw) !== ev.resolution.catalogSearch?.requested) return;
    return (await refreshResolution(ev, p))?.text;
  }
  if (ev.catalogRequested && p.catalog !== "advisor" && !ev.medium && !ev.products.length && !ev.bundle) {
    const kind = catalogKind(raw);
    if (kind) return catalogAnswer(kind,p);
  }
  if (ev.medium) return;
  if (
    (!ev.bundle && (ev.photoIntent === "request" || photoIntent(raw) === "request")) ||
    ev.products.length > 12
  )
    return verifiedGallery(raw, ev, p);
  const query = normalizeRequest(raw)
    .replace(/^(?:hola|buenos dias|buenas tardes|buenas noches|buenas) /, "")
    .replace(/ (?:por favor|porfa|gracias)$/, "");
  if (!ev.bundle && !ev.products.length) {
    if (/^(?:hola|hol[a]+|buenos dias|buenas(?: tardes| noches)?|buen dia)$/.test(query))
      return p.greeting || astraGreeting;
    const topic =
      hoursQuestion(query)
        ? "hours"
        : locationQuestion(query)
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
      query,
    )
  )
    return catalogAnswer("catalog",p);
  if (ev.bundle) {
    const b = ev.bundle;
    if (
      (b.expires ?? Infinity) <= now ||
      b.topics.some(
        (t) =>
          !["catalog", "hours", "location", "shipping", "discount", "purchase", "gift", "returns"].includes(
            t,
          ),
      ) ||
      (b.topics.includes("catalog") && p.catalog === "advisor") ||
      b.notices.some((n) =>
        /no pude confirmar el modelo|no tengo disponibilidad confirmada del producto|producto [0-9]+[.?]/i.test(
          n,
        ),
      ) ||
      b.lines.some((l) => l.details.some((d) => !d.id))
    )
      return;
    if (b.topics.includes("returns") && (b.topics.length !== 1 || b.lines.length)) return;
    const cards = await currentOptions(ev.products);
    const result = renderBundle(cards, ev, p);
    if (result.status !== 200) return;
    const body = photoDelivery(result.text, result.evidence, p).text;
    if (
      body.length > 1000 ||
      /asesora|revisar la consulta adicional|aprobad[ao]|confirmamos (?:el|tu) (?:pago|pedido)|pendiente de verificar/i.test(
        body,
      )
    )
      return;
    return body;
  }
  const code = requestedCode(raw);
  if (
    ev.products.length === 1 &&
    (!ev.focus || ["price", "stock"].includes(ev.focus.topic)) &&
    !ev.comparison &&
    code
  ) {
    const [card] = await currentOptions(ev.products);
    if (
      card &&
      matchesCode(code, card) &&
      !/[\r\n]|https?:|www\./i.test(card.name) &&
      card.unitPriceValue > 1
    ) {
      // Photo eligibility is checked separately, including conflicting printed prices.
      return quoteMatch(card, { ...ev, shopping: { query: card.code, specific: true } }, p).text;
    }
  }
  return verifiedGallery(raw, ev, p);
}

export const deliveryIO = {
  enabled: draftServices.enabled,
  read: reviewThread,
  policy: currentPolicy,
  conversation: socialConversation,
  upload: prepareCatalogUpload,
  async post(conversationId: string, inboxId: string, text: string, id: string, mediaFile?: CatalogUpload) {
    return socialRequest<SocialMessage>(
      "/conversations/" + conversationId + "/messages",
      { inboxId, ...(text ? { text } : {}), ...(mediaFile ? { mediaFile } : {}) },
      id,
    );
  },
  author: saveSocialAuthor,
};
export async function dispatchVerified(job: AstraDraft, io = deliveryIO) {
  const started = Date.now();
  const { channel, conversationId, messageId } = job;
  if (
    !autoChannel(channel) ||
    job.state !== "ready" ||
    !job.evidence ||
    Date.now() - job.receivedAt.getTime() >= ageLimit
  )
    return;
  if (channel === "WHATSAPP" && io === deliveryIO && await (await import("./ycloud-usage")).whatsappBotPaused()) return;
  const key = keyOf(job);
  const target: DraftTarget = { channel, conversationId, messageId };
  const where = { channel_conversationId_messageId: key };
  const control = await prisma.astraDeliveryChannel.findUnique({ where: { channel } });
  const since = control?.enabledFrom;
  if (!since || job.receivedAt < since || Date.now() - job.receivedAt.getTime() < 5000) return;
  const salesSince = channel === "WHATSAPP" ?
    (await prisma.astraDeliveryChannel.findUnique({where:{channel:"WHATSAPP_VENTAS"}}))?.enabledFrom : undefined;
  if (channel === "WHATSAPP" && (!salesSince || job.receivedAt < salesSince)) return;
  const ev = job.evidence as unknown as Evidence;
  if (!ev.batchDigest) return;
  const claimed = await prisma.astraDispatch.createMany({
    data: [{ ...key, state: "checking", createdAt: new Date() }],
    skipDuplicates: true,
  });
  if (!claimed.count) {
    // A recovery can only claim its own new draft generation. Never reuse a
    // reservation once a provider call could have happened.
    const retry = await prisma.astraDispatch.updateMany({
      where: { ...key, state: "regenerated-" + job.attempts },
      data: { state: "checking" },
    });
    if (!retry.count) return;
  }
  let status = "review";
  let manualAttention = false;
  try {
    const policy = await io.policy(channel);
    if (!policy.config.enabled || policy.revision !== job.policyRevision || !(await io.enabled())) return;
    const check = async () =>
      currentBatch(key, await io.read(target, policy.config.history), since, ev, policy.config.history,Date.now(),salesSince ?? undefined);
    const initial=await io.read(target,policy.config.history);
    if(channel==="WEB" && initial?.[0]?.id===messageId) {
      manualAttention = supportThread(initial) || protectedInquiry(initial[0].content) ||
        /\b(?:asesor[a]?s?|persona|humano|reclamo|devolucion|pague|comprobante|voucher|transferencia|garantia|cancelar|estafa)\b/.test(words(initial[0].content));
    }
    const raw=currentBatch(key,initial,since,ev,policy.config.history,Date.now(),salesSince ?? undefined) ?? "";
    const pair=channel==="WEB" && initial && ev.medium==="image" ? webPhotoPrice(initial,since) : undefined;
    if(pair && (!policy.config.matchPhoto || !policy.config.interpretNames || policy.config.training?.behavior?.clarification==="review" ||
        matchRule(policy.config,pair.text.content)))return;
    const askReference=async()=>missingReference(key,await io.read(target,policy.config.history),since,ev,policy.config);
    const reference=!raw && ((channel==="MESSENGER" && ["Análisis visual no disponible","Verificación de catálogo"].includes(ev.reason)) ||
      (channel==="WEB" && ev.medium==="image"))
      ? await askReference() : undefined;
    const followUp = !raw && !reference && !manualAttention && channel==="WEB" && initial?.[0]?.id===messageId
      ? webPhotoQuestion(initial,since,ev,policy.config) : undefined;
    const prompt = reference || followUp?.text;
    if(!raw && !prompt)return;
    if(prompt && (await prisma.astraHandoff.findFirst({where:{channel,conversationId,closedAt:null}}) ||
      await prisma.astraSale.findFirst({where:{channel,conversationId,order:{status:"PENDING"}}})))return;
    const answer = raw ? await verifiedText(ev, policy.config, raw) : undefined;
    if((pair || ev.lesson) && raw && !answer)return;
    if(ev.lesson && (!raw || prompt))return;
    let base = prompt || answer || (raw && clarification(raw, ev, policy.config));
    if (channel === "WEB" && base && isGreeting(words(raw))) {
      const greeting = words(policy.config.greeting || astraGreeting);
      const introduced = initial?.slice(1).some(turn => turn.direction === "OUTBOUND" && !turn.outgoingPhoto &&
        turn.astraReply && ["sent", "read"].includes(turn.status ?? "") &&
        turn.createdAt <= job.receivedAt && +job.receivedAt - +turn.createdAt <= windowMs &&
        words(turn.content).startsWith(greeting));
      if (words(base) === greeting && introduced) base = "Aquí estoy. ¿En qué te puedo ayudar?";
    }
    if(base && raw && !answer && !prompt && policy.config.history && initial){
      // Never send the same fallback in a loop. Keep the review state so
      // an adviser can see the unresolved question instead.
      const prior=initial.slice(1,policy.config.history+1).find(t=>t.direction==="OUTBOUND");
      if(prior?.astraReply && prior.status!=="failed" && prior.status!=="deleted" &&
        +initial[0].createdAt- +prior.createdAt<=windowMs && words(prior.content)===words(base))return;
    }
    const text = base && !followUp && channel==="WEB" && !ev.products.length && !ev.medium && !matchRule(policy.config,raw)
      ? await learnedClosing(channel,policy.config,base) : base;
    if (!text || text.length > 1000) {
      if (job.attempts < 2) status = "deferred";
      return;
    }
    if (!(await io.enabled())) return;
    const photos = answer && raw ? await deliveryPhotos(ev, policy.config, raw, answer) : [];
    const quantityFor = quantityTarget(text, ev);
    const commercial = ev.resolution?.commercial ?? (answer && !ev.bundle && !ev.sequence && !ev.resolution?.groups.some(g=>g.unavailable) &&
      ev.products.every(p=>p.id && (answer.includes("("+p.code+")") || p.code===quantityFor?.code))
      ? startCommercial(ev.products.map(p=>p.code),ev.products.map(p=>p.id!)) : undefined);
    if(commercial && !ev.resolution?.commercial && ev.shopping?.max && ev.shopping.max>0)
      commercial.budget=Math.round(ev.shopping.max*100);
    if(commercial && !ev.resolution?.commercial && ev.resolution?.brief?.quantity && commercial.selected){
      commercial.quantity=ev.resolution.brief.quantity;
      if(ev.resolution.brief.destination)commercial.destination=ev.resolution.brief.destination;
    }
    const bareImage = ev.medium==="image" && ev.mediaQuote && initial?.[0]?.media?.kind==="image" &&
      !plainCustomer(initial[0]).trim() && !pair;
    const photoOnly = galleryIntro(bareImage ? "foto de producto" : raw, text, photos.map(photo => photo.code));
    if(ev.sequence && (!answer || photos.length!==ev.products.length ||
        photos.some((photo,i)=>photo.code!==ev.products[i].code) ||
        (photos.length>1 && !galleryCaptions(answer,photos.map(p=>p.code)))))return;
    const id = "astra-" + createHash("sha256").update(JSON.stringify(key)).digest("hex");
    if (!raw && channel!=="MESSENGER" && !(channel==="WEB" && prompt))return;
    if (channel === "WHATSAPP") {
      if (!answer || ev.resolution?.visual || /\b(?:yape|abono|pago|operacion|cuenta bancaria|deposit[eoa]|cajon|reclamos?)\b/.test(words(raw))) return;
      status = await whatsappDelivery(conversationId, messageId, job.receivedAt, since, answer, photos,
        async first => (!first || await check() === raw) &&
          (await io.policy(channel)).revision === policy.revision && await io.enabled() &&
          (ev.bundle?.expires ?? Infinity) > Date.now() &&
          await verifiedText(ev, policy.config, raw) === answer &&
          JSON.stringify(await deliveryPhotos(ev, policy.config, raw, answer)) === JSON.stringify(photos),
        async () => {
          await prisma.astraDispatch.update({ where, data: { state: "sending" } });
          status = "unknown";
        }, undefined, photoOnly, quantityFor, commercial);
      return;
    }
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
          !(last.messageType === "TEXT" || (last.messageType === "IMAGE" && (prompt || ev.resolution?.visual || ev.sequence || ev.mediaQuote || ev.photoGuide)) ||
            (last.messageType==="AUDIO" && ev.medium==="audio" && ev.mediaQuote?.attachmentId===last.id)) ||
          last.status === "deleted" ||
          !messageId.startsWith("shop:")
        )
          return false;
        const active = await tx.astraDeliveryChannel.findUnique({ where: { channel } });
        if (
          active?.enabledFrom?.getTime() !== since.getTime() ||
          Date.now() - last.createdAt.getTime() >= ageLimit
        )
          return false;
        const revision = await tx.astraPolicy.findFirst({
          where: { channel },
          orderBy: { revision: "desc" },
        });
        if (revision && revision.revision !== policy.revision) return false;
        if (!await lockWebPhotoStock(tx, photos)) return false;
        // Recheck the exact photos and intervening messages under the chat lock.
        // A receipt or an edit to an earlier attachment invalidates the whole group.
        if (followUp) {
          const current=await tx.chatMessage.findMany({
            where:{conversationId}, orderBy:[{createdAt:"desc"},{id:"desc"}],take:followUp.group.length,
            select:{id:true,createdAt:true,content:true,direction:true,senderType:true,status:true,messageType:true},
          });
          if (current.length!==followUp.group.length || current.some((row,i)=>{
            const turn=followUp.group[i];
            return row.id!==turn.id || row.status!==turn.status || +row.createdAt!==+turn.createdAt ||
              row.content.trim()!==turn.content || row.direction!=="INBOUND" || row.senderType!=="CUSTOMER" ||
              row.messageType!==(turn.media ? "IMAGE" : "TEXT");
          })) return false;
        }
        const checkedIds=followUp?.group.map(t=>t.id) ?? (pair?[messageId,pair.image.id,pair.text.id]:[messageId]);
        if (ev.lesson && !await lessonStillActive(ev,raw,policy.config,tx))return false;
        if ((ev.lesson || pair || prompt) && (await tx.astraHandoff.findFirst({where:{channel,conversationId,closedAt:null}}) ||
          await tx.astraSale.findFirst({where:{channel,conversationId,order:{status:"PENDING"}}}) ||
          await tx.astraProof.findFirst({where:{channel,conversationId,messageId:{in:checkedIds}}}))) return false;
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
            metadata: { astra: true, ...(commercial ? {commercial} : {}), ...(quantityFor ? { quantityFor } : {}), ...(photos.length ? { photoOnly } : {}) },
          },
        });
        for (const [i, { code, url }] of photos.entries()) {
          const photoId = id + "-photo-" + i;
          await tx.chatMessage.create({
            data: {
              id: photoId,
              externalMessageId: photoId,
              conversationId,
              createdAt,
              messageType: "IMAGE",
              mediaUrl: url,
              content: "",
              direction: "OUTBOUND",
              senderType: "BOT",
              status: "sent",
              metadata: { astra: true, productCode: code },
            },
          });
        }
        await tx.conversation.update({
          where: { id: conversationId },
          data:
            ev.resolution?.type === "delay" || ev.resolution?.type === "dispatchFollowUp"
              ? { status: "REQUIERE_ASESOR", botEnabled: false, lastMessageAt: createdAt }
              : ev.resolution?.type === "webOrder"
              ? { status: "REQUIERE_ASESOR", lastMessageAt: createdAt }
              : { status: "ESPERANDO_CLIENTE", lastMessageAt: createdAt, unreadCount: 0 },
        });
        await tx.astraDispatch.update({ where, data: { state: "sent" } });
        return true;
      });
      if (sent) status = "sent";
      return;
    }
    if (channel !== "MESSENGER" || !/^\d+$/.test(conversationId)) return;
    const uploads: CatalogUpload[] = [];
    for (const photo of photos) {
      try {
        uploads.push(await io.upload(photo.code, photo.url));
      } catch {
        // The upload step cannot contact the recipient. Retry it once, never retry a post.
        try {
          uploads.push(await io.upload(photo.code, photo.url));
        } catch {
          console.warn("[astra] Foto de catálogo no disponible para la entrega.");
        }
      }
    }
    if (
      (await io.policy(channel)).revision !== policy.revision ||
      (prompt ? await askReference()!==prompt : !(await check())) ||
      ((photos.length || ev.lesson) &&
        ((await verifiedText(ev, policy.config, raw)) !== text ||
          JSON.stringify(await deliveryPhotos(ev, policy.config, raw, text)) !== JSON.stringify(photos)))
    )
      return;
    if((ev.sequence || photoOnly) && uploads.length!==photos.length)return;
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
    const notice =
      uploads.length < photos.length
        ? "\nNo pude adjuntar todas las imágenes. Puedes ver los modelos en https://tiendavirtualsuper.com/catalogo"
        : "";
    const outgoing = text.length + notice.length <= 1000 ? text + notice : text;
    const referral = catalogReferral(outgoing);
    const captions = photoOnly ? uploads.map(() => "") : !referral && uploads.length===photos.length
      ? galleryCaptions(outgoing,photos.map(p=>p.code)) : undefined;
    const reply = await io.post(
      conversationId,
      inbox.inboxId,
      captions?.[0] ?? referral?.body ?? outgoing,
      id,
      uploads[0],
    );
    if (!reply?.id || reply.sendError) return;
    status = "accepted";
    await io.author("messenger", conversationId, reply.id, "Astra");
    if (referral) {
      await prisma.astraReferral.create({ data: { id: referral.id, conversationId, messageId, outboundId: reply.id } })
        .catch(() => console.warn("[astra] No se pudo vincular la referencia del catálogo."));
    }
    let lastSent = reply.id;
    for (let i = 1; i < uploads.length; i++) {
      status = "partial";
      const next = await io.conversation(conversationId, "messenger");
      if (
        !next.conversation.botEnabled ||
        next.conversation.assignedUserId ||
        next.conversation.archivedAt ||
        next.inbox.id !== inbox.id ||
        next.conversation.id !== conversationId ||
        next.inbox.channel !== "messenger" ||
        next.conversation.messages
          ?.filter((m) => m.contactInboxId === inbox.id && !m.deletedAt)
          .sort(
            (a, b) =>
              Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
              b.id.localeCompare(a.id, "en", { numeric: true }),
          )[0]?.id !== lastSent ||
        (await io.policy(channel)).revision !== policy.revision ||
        !(await io.enabled()) ||
        (await prisma.astraDeliveryChannel.findUnique({ where: { channel } }))?.enabledFrom?.getTime() !==
          since.getTime()
      )
        return;
      if ((ev.sequence && await verifiedText(ev,policy.config,raw)!==text) ||
        JSON.stringify(await deliveryPhotos(ev,policy.config,raw,text))!==JSON.stringify(photos)) return;
      const more = await io.post(conversationId, inbox.inboxId, captions?.[i] ?? "", id + "-" + i, uploads[i]);
      if (!more?.id || more.sendError) return;
      lastSent = more.id;
      await io.author("messenger", conversationId, lastSent, "Astra");
      status = "accepted";
    }
    if(ev.sequence && ev.products.length){
      await prisma.astraCheckout.createMany({skipDuplicates:true,data:[{
        id:receiptKey(channel,conversationId,messageId),channel,conversationId,messageId,
        kind:ev.products.length>1?"select":"ask",status:"accepted",outgoingId:lastSent,
        payload:{choices:ev.products.map(p=>p.code),asking:true,shown:photos.map(p=>p.url),
          ...(ev.products.length===1?{proposedQty:1}:{})}
      }]});
    }
  } catch (error) {
    // No automatic retry after the provider request, even on a timeout.
    if (status === "review" && job.attempts < 2) status = "deferred";
    throw error;
  } finally {
    turnTrace(job,"delivery",started,manualAttention ? "handoff" : "dispatch",status,ev);
    if (status !== "sent") await prisma.astraDispatch.update({ where, data: { state: status } });
    // "review" belongs to this message. The unassigned conversation already
    // remains in REQUIERE_ASESOR. Preserve sensitive cases and requests for a human.
    if (channel==="WEB" && status==="review" && manualAttention)
      await prisma.conversation.updateMany({
        where:{id:conversationId,channel,assignedUserId:null,botEnabled:true,status:"REQUIERE_ASESOR",lastMessageAt:job.receivedAt},
        data:{botEnabled:false},
      });
  }
}

// Recover a bounded number of fresh unanswered jobs. The generation worker
// re-reads the thread, then delivery verifies policy, owner and latest ID again.
export async function recoverPending() {
  return prisma.$executeRaw`
    WITH candidates AS (
      SELECT a.channel,a."conversationId",a."messageId",a.attempts FROM "AstraDraft" a
      JOIN "AstraDeliveryChannel" c ON c.channel=a.channel
      LEFT JOIN "AstraDispatch" d ON d.channel=a.channel AND d."conversationId"=a."conversationId" AND d."messageId"=a."messageId"
      WHERE a.channel='WEB' AND a."receivedAt">=c."enabledFrom"
        AND a."receivedAt" BETWEEN (now() AT TIME ZONE 'UTC') - interval '95 seconds'
        AND (now() AT TIME ZONE 'UTC') - interval '15 seconds'
        AND ((a.state='ready' AND d.state='deferred' AND a.attempts<2 AND d."updatedAt"<(now() AT TIME ZONE 'UTC')-interval '8 seconds')
          OR (d.channel IS NULL AND a.state IN ('failed','review') AND a.attempts<3))
        AND NOT EXISTS (SELECT 1 FROM "AstraDraft" newer WHERE newer.channel=a.channel
          AND newer."conversationId"=a."conversationId" AND newer."receivedAt">a."receivedAt")
      ORDER BY a."receivedAt" DESC LIMIT 6 FOR UPDATE OF a SKIP LOCKED
    ), reserved AS (
      UPDATE "AstraDispatch" d SET state='regenerated-'||(a.attempts+1)::text,"updatedAt"=(now() AT TIME ZONE 'UTC')
      FROM candidates a WHERE d.channel=a.channel AND d."conversationId"=a."conversationId" AND d."messageId"=a."messageId" AND d.state='deferred'
      RETURNING d.channel,d."conversationId",d."messageId"
    )
    UPDATE "AstraDraft" a SET state='pending',text=NULL,evidence=NULL,"dueAt"=(now() AT TIME ZONE 'UTC')
    FROM candidates c WHERE a.channel=c.channel AND a."conversationId"=c."conversationId" AND a."messageId"=c."messageId"
    AND (a.state IN ('failed','review') OR EXISTS (SELECT 1 FROM reserved r WHERE r.channel=a.channel
       AND r."conversationId"=a."conversationId" AND r."messageId"=a."messageId"))
  `;
}
export async function dispatchLoop() {
  if (!(await deliveryIO.enabled())) return;
  await recoverPending();
  const jobs = await prisma.$queryRaw<AstraDraft[]>`
    SELECT a.* FROM "AstraDraft" a JOIN "AstraDeliveryChannel" c ON c.channel=a.channel
    LEFT JOIN "AstraDispatch" d ON d.channel=a.channel AND d."conversationId"=a."conversationId" AND d."messageId"=a."messageId"
    WHERE a.channel IN ('WEB','WHATSAPP') AND (d.channel IS NULL OR d.state='regenerated-'||a.attempts::text) AND a.state='ready'
      AND a."receivedAt">=c."enabledFrom" AND a."receivedAt" BETWEEN (now() AT TIME ZONE 'UTC') - interval '120 seconds'
        AND (now() AT TIME ZONE 'UTC') - interval '5 seconds'
    ORDER BY a."receivedAt" DESC LIMIT 6`;
  const results = await Promise.allSettled(jobs.map((j) => dispatchVerified(j)));
  if (results.some((r) => r.status === "rejected"))
    console.warn("[astra] No se pudo verificar una respuesta automática.");
}
