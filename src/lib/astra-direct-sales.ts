import { turnTrace } from "./astra-turn-trace";
import { salesPhotos, selectionCards, socialStockReply } from "./astra-sales-photos";
import { galleryIntro } from "./web-catalog";
import { numberChatSummary } from "./chat-order-series";
import { chatOrderReferences } from "./chat-order-code";
import {isAlbumPrompt,photoPrices,positionOf,quotedPosition} from "./astra-photo-sequence";
import { quoteFollowup, replyInContext } from "./astra-quote-context";
import { cartFromReceipt, quoteReply } from "./astra-quote-reply";
import { technicalReply } from "./astra-negotiation";
import { affirmative, continueNegotiation } from "./astra-affirmative";
import { photoIntent } from "./astra-photo-request";
import {purchaseDetails,resumeQuote} from "./astra-brief-offer";
import { astraGreeting, isGreeting, windowMs } from "./astra-sales-context";
import { asksUnits, unitReply, pendingUnits } from "./astra-quantity-context";
import { commercialIntent, recallCommercial } from "./astra-commercial-memory";
import { salesLessons, chooseStep, learnedClosing } from "./astra-coaching";
import { followQuantity } from "./astra-sales-followup";
import { normalizeRequest, priceRequest, quoteSubject, modelClarification, tradeOffer, protectedInquiry, splitStockQuery } from "./astra-sales-context";
import { queueAdvisor, deliveryReply } from "./astra-handoff";
import { disableSocialBot } from "./social-inbox";
import type { AstraDraft, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { publishReceiptNotice, receiptNotice } from "./astra-receipt-balance";
import { collectProof, receiptKey } from "./astra-collection";
import { ownsPaymentChat } from "./advisor-payment";
import { orderConfirmation, planCart, type Answer, type Cart, type DirectChannel } from "./astra-chat-cart";
import {
  salesKey,
  readSalesThread,
  sendSalesAnswer,
  uploadSheet,
  uploadProductPhotos,
} from "./astra-sales-provider";
import { verifyOrder, WebOrderConflict } from "./web-order-service";
import { sheetCaption, sheetVersion } from "./astra-payment-sheet";
import { createChatOrder } from "./astra-sale-order";
import { words } from "./astra-policy";
import { currentPolicy } from "./astra-policy-store";
import { draftServices } from "./whatsapp-draft";
import { phone } from "./ycloud-events";
import { whatsappBotPaused } from "./ycloud-usage";
import { salesChannelMessage, salesChannelUrl, salesDraftUrl } from "./web-assistant-shortcuts";
import { isAdultAssistantProduct } from "./shop-assistant";
import { buildSellableProductWhere } from "./store-shared";
import { salesGuard } from "./astra-eligibility";
import { approvedLesson } from "./astra-lesson-store";
import { learningEnabled } from "./astra-learning";
import { hasOwnViews } from "./product-ad-references";
import { modelCandidates, modelInquiry } from "./astra-model-inquiry";
import { selected } from "./astra-options";
import type { Policy } from "./astra-policy";
import type { Incoming } from "./astra-collection";

// Resolve verified catalogue questions in the originating channel. Keep
// referrals for everything else, especially payments and existing orders.
export async function productBeforeReferral(input:Incoming,policy:Policy) {
  if(!policy.enabled || !policy.interpretNames || policy.catalog==="advisor" ||
    policy.training?.behavior?.clarification==="review" || protectedInquiry(input.text))return false;
  const {channel,conversationId,messageId,text,files}=input;
  if(!files.length) {
    if(await (await import("./astra-semantic")).semanticReady(text))return true;
    const model=modelInquiry(text);
    if(!model)return false;
    if(await approvedLesson(channel,text,policy))return true;
    const {identities}=await import("./astra-catalog-retrieval");
    const items=modelCandidates(model,await identities(),!selected(policy,"literal"));
    return items.length>0 && items.every(item=>!isAdultAssistantProduct(item));
  }
  if(files.length!==1 || files[0].kind!=="IMAGE" || !learningEnabled(policy,true) ||
    !/^(?:imagen|foto de producto|precio|cuanto cuesta|stock|disponible|lo tienen)?$/.test(words(text)))return false;
  if(await prisma.astraProof.findFirst({where:{channel,conversationId,messageId},select:{id:true}}))return false;
  if(policy.multipleViews && await hasOwnViews())return true;
  if(!await prisma.superBotCorrection.findFirst({where:{channel:"ASTRA_"+channel,status:"ACCEPTED",rule:"photo"},select:{id:true}}))return false;
  const {downloadIncoming}=await import("./astra-media-files");
  const id=channel==="MESSENGER"?files[0].attachmentId:messageId;
  const bytes=await downloadIncoming({channel,conversationId,source:{id:messageId,media:{kind:"image",id}}}).catch(()=>null);
  return !!bytes && !!await approvedLesson(channel,bytes,policy);
}

// Only public codes verified by inventory can cross channels. Never pass the
// customer's text or attachment in the link. The web chat reprices on send.
export async function messengerProductCode(raw:string,lookup=async(code:string)=>prisma.product.findFirst({
  where:{AND:[salesGuard,buildSellableProductWhere(),{code,unitPrice:{gt:1},stockUnits:{gt:0},isVisible:true}]},
  select:{code:true,name:true,category:true,brand:true},
})){
  const match=/^(?:(?:hola|precio|presio|del|de|el|tienen|tienes|codigo|cod|modelo|quiero|busco|cuanto cuesta) )*([a-z]{1,4}\d{2,6}(?:-[a-z]{2,12})?)(?: (?:precio|stock|por favor))?[?!.]*$/i.exec(raw.trim());
  if(!match || /^p\d+$/i.test(match[1]))return;
  const code=match[1].toUpperCase();
  const item=await lookup(code);
  if(item?.code===code && !isAdultAssistantProduct(item))return code;
}

export function messengerFollowup(raw:string) {
  return /^[?¿]+$/.test(raw.trim()) || priceRequest(raw.replace(/\s+pf[.!?]*$/i,""))==="precio" ||
    /^(?:stock|tienen|lo tienen|presio|disponible)$/.test(words(raw));
}

// Reconcile the refreshed inbox with the message that triggered the reply.
// Category guesses, alternatives and other photos cannot identify a SKU.
export async function messengerPhotoCode(
  turns:import("./whatsapp-draft").Turn[] | null, latestId:string, photo:import("./astra-collection").Incoming,
  identify:(source:import("./whatsapp-draft").Turn[])=>Promise<{attachmentId:string;code:string}|undefined>,
  verify:(code:string)=>Promise<string|undefined>=messengerProductCode,
) {
  const i=photo.messageId===latestId ? 0 : 1;
  if(photo.channel!=="MESSENGER" || photo.files.length!==1 || photo.files[0].kind!=="IMAGE" ||
     turns?.[0]?.id!==latestId || turns[i]?.id!==photo.messageId || turns[i].media?.kind!=="image" ||
     turns[i].media?.id!==photo.files[0].attachmentId || turns.slice(0,i+1).some(t=>t.direction!=="INBOUND" || t.senderType!=="CUSTOMER"))return;
  const source=turns.slice(i);
  if(messengerFollowup(photo.text))source[0]={...source[0],content:"precio"};
  const ref=await identify(source);
  if(ref && ref.attachmentId===photo.files[0].attachmentId)return verify(ref.code);
}

export const salesIO = {
  read: readSalesThread,
  post: sendSalesAnswer,
  upload: uploadSheet,
  products: uploadProductPhotos,
  enabled: draftServices.enabled,
};

// Recover a request split across short messages only when the last bot
// question explicitly identifies the product. Never reuse payment context.
export function kidsCameraFollowup(previous:string, messages:string[]) {
  if (!/^(?:necesitas|buscas|quieres) (?:la |una )?camara (?:con ese mismo diseno|igual|de ese modelo) o te muestro (?:modelos|opciones) similares(?: con precio)?$/.test(words(previous))) return false;
  const batch = messages.map(normalizeRequest).filter(Boolean).join(" ");
  return /^(?:(?:muestra|muestrame|ensename)(?: lo (?:q|que) tiene[ns]?)?(?: y)?(?: con)? precios? )?(?:pero )?(?:(?:q|que) sea )?para (?:ninos|ninas)$/.test(batch);
}
type Job = Pick<AstraDraft, "channel" | "conversationId" | "messageId" | "receivedAt" | "state">;
const day = 86400000;
export async function enabledFrom(channel: DirectChannel) {
  const keys = channel === "MESSENGER" ? [salesKey(channel), channel] : [salesKey(channel)];
  const rows = await prisma.astraDeliveryChannel.findMany({ where: { channel: { in: keys } } });
  return rows.length === keys.length && rows.every((row) => row.enabledFrom)
    ? Math.max(...rows.map((row) => +row.enabledFrom!))
    : 0;
}
export async function directSales(job: Job, io = salesIO, stockOnly = false): Promise<boolean> {
  const started=Date.now();
  const skip=(reason:"duplicate"|"paused"|"handoff"|"changed"|"invalid-answer"|"policy"|"proof")=>{
    turnTrace(job,"sale",started,reason,"skipped");
    return true;
  };
  const { channel, conversationId, messageId, receivedAt } = job;
  if (job.state !== "running") return false;
  if (channel === "WEB") {
    if(messageId.startsWith("shop:photo-"))
      return !!(await prisma.astraProof.findFirst({where:{channel,conversationId,messageId}})) && skip("proof");
    if(!messageId.startsWith("shop:") || messageId.startsWith("shop:order-") ||
      messageId.startsWith("shop:voice-") || !await io.enabled())return false;
    const {webChatSale}=await import("./web-chat-sales");
    return webChatSale(conversationId,messageId,receivedAt);
  }
  if (channel !== "WHATSAPP" && channel !== "MESSENGER") return false;
  const chat = { channel, conversationId } as const;
  const since = await enabledFrom(channel);
  if (!since || +receivedAt < since || Date.now() - +receivedAt > day) return false;
  const id = receiptKey(channel, conversationId, messageId);
  if (await prisma.astraCheckout.findUnique({ where: { id } })) return skip("duplicate");
  const thread = await io.read(chat);
  const latest = thread?.incoming[0];
  if (!thread || !latest || latest.messageId !== messageId || +latest.receivedAt < since) return false;
  if (stockOnly && (thread.incoming.length !== 1 || latest.files.length || thread.hadAgent)) return false;
  let answer: Answer | undefined;
  let proofOrderId: string | undefined;
  for (const msg of stockOnly ? [] : thread.incoming.slice().reverse()) {
    if (+msg.receivedAt < since || +msg.receivedAt < +latest.receivedAt - 120000) continue;
    const proof = await prisma.$transaction((tx) => collectProof(tx, msg));
    if (proof?.orderId && msg.files.length) proofOrderId = proof.orderId;
    if (proof) answer = { kind: "notice", text: proof.text, cart: {} };
  }
  if (
    await prisma.astraHandoff.findFirst({
      where: { ...chat, closedAt: null, OR: [{ kind: {in:["carton","technical"]} }, {kind:"pickup_shipping",OR:[{orderId:null},{sale:{order:{status:"PAID"}}}]}, { sale: { order: { status: "PENDING" } } }] },
    })
  )
    return skip("handoff");
  if (!thread.enabled || Date.now() - +latest.receivedAt >= 120000 || !(await io.enabled())) return !!answer && skip("proof");
  if (channel === "WHATSAPP" && io === salesIO && await whatsappBotPaused()) return skip("paused");
  const policy = await currentPolicy(channel);
  const raw = latest.text;
  let stockReply: Awaited<ReturnType<typeof socialStockReply>>;
  if(!answer && tradeOffer(raw))return skip("policy");
  if (
    !policy.config.enabled ||
    policy.config.rules.some((r) => (" " + words(raw) + " ").includes(" " + words(r.phrase) + " "))
  )
    return !!answer && skip("proof");
  if (!answer) {
    const pendingSale = await prisma.astraSale.findFirst({
      where: { ...chat, order: { status: "PENDING" } }, select: { orderId: true },
    });
    if (!pendingSale && thread.incoming.length === 1 && !latest.files.length && !thread.hadAgent &&
        !await prisma.astraHandoff.findFirst({where:{...chat,closedAt:null}})) {
      stockReply = await socialStockReply(raw,policy.config);
      if (stockReply) {
        const choices = stockReply.photos.map(p => p.code);
        answer = {kind:choices.length > 1 ? "select" : choices.length ? "ask" : "notice",
          text:stockReply.text,cart:{choices}};
      }
    }
    if (stockOnly && !stockReply) return false;
    if (!answer && !pendingSale && io === salesIO) {
      if(channel==="WHATSAPP" && policy.config.history && policy.config.interpretNames &&
         thread.incoming.length===1 && !latest.files.length && !thread.hadAgent && commercialIntent(raw)){
        const {reviewThread}=await import("./astra-review");
        const turns=await reviewThread({...chat,messageId},policy.config.history);
        if(turns?.[0]?.id===messageId && (recallCommercial(turns,policy.config.history) ||
          (thread.previousAt && +thread.previousAt>=since && pendingUnits(turns,policy.config.history)?.id)))return false;
      }
      // Let the verified draft resolver handle the immediate reply before a channel referral.
      if (channel === "WHATSAPP" && policy.config.history && policy.config.interpretNames &&
          thread.incoming.length === 1 && !latest.files.length && !thread.hadAgent &&
          thread.previousBot && thread.previousAt && +thread.previousAt >= since &&
          latest.receivedAt >= thread.previousAt && +latest.receivedAt - +thread.previousAt <= windowMs &&
          asksUnits(thread.previousText) && unitReply(raw)) return false;
      if(thread.incoming.length===1 && await productBeforeReferral(latest,policy.config))return false;
      const reminder=thread.previousText.includes(salesChannelUrl) || thread.previousText.includes(salesDraftUrl);
      const prior=thread.incoming[1];
      const context = prior ? (!prior.files.length && +prior.receivedAt>=since && +latest.receivedAt- +prior.receivedAt<120000 ? prior.text : "")
        : reminder && thread.previousBot ? thread.previousRequest : "";
      const follow=messengerFollowup(raw);
      const canRefer=channel==="MESSENGER" && policy.config.catalog!=="advisor" && policy.config.interpretNames;
      const allowedContext=policy.config.history && context && !policy.config.rules.some(r=>(" "+words(context)+" ").includes(" "+words(r.phrase)+" "));
      const inquiry=canRefer && !latest.files.length ? (follow && allowedContext && !isGreeting(words(context!)) ? context : raw) : "";
      let verified= inquiry ? await messengerProductCode(inquiry) : undefined;
      const photo = latest.files.length ? latest : follow && prior && +latest.receivedAt- +prior.receivedAt<120000 ? prior : undefined;
      const photoQuestion=follow || (photo===latest && !!prior && !prior.files.length && +prior.receivedAt>=since &&
        +latest.receivedAt- +prior.receivedAt<120000 && messengerFollowup(prior.text));
      if(canRefer && policy.config.images && policy.config.matchPhoto && photo && photo.files.length===1 &&
         photo.files[0].kind==="IMAGE" && +photo.receivedAt>=since && policy.config.history>=thread.incoming.length &&
         thread.incoming.length<=2 && thread.incoming.every(m=>!protectedInquiry(m.text) &&
           !policy.config.rules.some(r=>(" "+words(m.text)+" ").includes(" "+words(r.phrase)+" "))) &&
         thread.incoming.filter(m=>m.files.length).length===1){
        const {reviewThread}=await import("./astra-review");
        const {localPhotoDraft}=await import("./astra-media");
        const turns=await reviewThread({...chat,messageId},policy.config.history).catch(()=>null);
        verified=await messengerPhotoCode(turns,messageId,photo,async source=>{
          const local=await localPhotoDraft("MESSENGER",conversationId,source,policy.config).catch(()=>undefined);
          return local?.status===200 ? local.evidence?.mediaQuote : undefined;
        });
      }
      const text=canRefer && !verified && photo?.files.some(f=>f.kind==="IMAGE") && photoQuestion && !protectedInquiry(photo.text)
        ? "Para confirmar el modelo y el precio, envía una foto donde se vea la etiqueta o escribe el código en nuestro chat de ventas.\n"+salesChannelUrl
        : salesChannelMessage(reminder,inquiry,verified);
      answer = { kind: "notice", cart: {}, text };
    }
  }
  if (!answer && (!raw || latest.files.length || /^(?:Sticker|Audio|Video|Imagen|Documento|Nota de voz)$/i.test(raw.trim()))) return false;
  if(!answer && (photoPrices(raw)||positionOf(raw)) && thread.incoming[1]?.files.some(f=>f.kind==="IMAGE") &&
     +latest.receivedAt- +thread.incoming[1].receivedAt<120000)return false;
  const previous = await prisma.astraCheckout.findFirst({
    where: { ...chat, createdAt: { gte: new Date(Date.now() - day) } },
    orderBy: { createdAt: "desc" },
  });
  const recentOffer =
    !!thread.previousAt &&
    +thread.previousAt <= +latest.receivedAt &&
    +latest.receivedAt - +thread.previousAt <= 15 * 60000;
  const isLast =
    !!previous &&
    +latest.receivedAt >= +previous.createdAt &&
    (+latest.receivedAt - +previous.createdAt <= 60 * 60000 ||
      (thread.previousBot && !thread.hadAgent && +previous.createdAt>=since &&
       ["ask","select"].includes(previous.kind) && !(previous.payload as Cart)?.webOrder &&
       !(previous.payload as Cart)?.box && !orderConfirmation(raw))) &&
    previous.status === "accepted" &&
    previous.outgoingId === thread.previousId;
  if(!answer && thread.previousBot && isAlbumPrompt(thread.previousText) && positionOf(raw))return false;
  const prior: Cart = isLast && previous.kind !== "pay" ? cartFromReceipt(previous.payload as Cart) : {};
  if (isLast && previous.kind === "ask") prior.asking = true;
  const offered =
    recentOffer &&
    thread.previousBot &&
    !isLast &&
    !/pago|abono|comprobante/i.test(thread.previousText) &&
    !(/^Pedido /i.test(thread.previousText) && chatOrderReferences(thread.previousText).length) &&
    /S\//.test(thread.previousText)
      ? [...new Set([...thread.previousText.matchAll(/\(([A-Z0-9_-]{2,36})\)/g)].map((m) => m[1]))]
      : [];
  if (recentOffer && thread.previousBot && !isLast && !offered.length &&
      /^¿Qué modelo deseas consultar entre [A-Z0-9_, -]+\?$/.test(thread.previousText)) {
    const listed=thread.previousText.match(/\b[A-Z]{1,6}\d{2,7}(?:-[A-Z0-9]+)?\b/g)??[];
    if (listed.length>=2 && listed.length<=5) offered.push(...listed);
  }
  if (
    !answer &&
    channel === "WHATSAPP" &&
    thread.incoming.length === 1 &&
    !recentOffer &&
    !prior.webOrder &&
    !prior.choices?.length &&
    isGreeting(words(raw))
  ) {
    answer = { kind: "notice", cart: {}, text: policy.config.greeting || astraGreeting };
  }
  const confirming = orderConfirmation(raw);
  let recheckMemory:(()=>Promise<boolean>)|undefined;
  if (!answer && confirming) {
    const pending = await prisma.astraSale.findFirst({
      where: { ...chat, order: { status: "PENDING" }, confirmedAt: null },
      select: { paymentReportedAt: true, order: { select: { orderNumber: true } } },
    });
    if (pending)
      answer = {
        kind: "notice",
        cart: {},
        text:
          "Ya hay un pedido pendiente en este chat, " +
          pending.order.orderNumber +
          (pending.paymentReportedAt
            ? ". Estamos revisando el abono. Si ya completaste el saldo, envía aquí el comprobante."
            : ". Si ya pagaste, envía el comprobante aquí. No repitas el pago."),
      };
    else if (!isLast || previous.kind !== "summary" || thread.incoming.length !== 1)
      answer = {
        kind: "ask",
        cart: {},
        text: "Revisemos los productos antes de confirmar. ¿Qué modelo y qué cantidad deseas?",
      };
  }
  if (!answer) {
    try {
      const number = "P-" + id.slice(0, 10).toUpperCase();
      const earlier = thread.incoming[1];
      const batch = thread.incoming.length<=3 && thread.incoming.every(m=>!m.files.length && +m.receivedAt>=since &&
        +latest.receivedAt- +m.receivedAt<=120000 && !policy.config.rules.some(r=>(" "+words(m.text)+" ").includes(" "+words(r.phrase)+" ")))
        ? thread.incoming.map(m=>m.text).reverse() : [];
      const camera = recentOffer && thread.previousBot && !prior.webOrder && !prior.choices?.length &&
        kidsCameraFollowup(thread.previousText,batch);
      const details=purchaseDetails(batch);
      if(details && !prior.webOrder && !prior.box && !prior.technicalChoice && !prior.cameraChoice &&
        !prior.detailChoice && !confirming && policy.config.history>=batch.length && thread.previousBot &&
        !thread.hadAgent && policy.config.interpretNames){
        let codes=prior.choices?.length?prior.choices:offered;
        if(!codes.length && io===salesIO){
          const {reviewThread}=await import("./astra-review");
          const recover=async()=>{
            const turns=await reviewThread({...chat,messageId},policy.config.history);
            if(!turns || thread.incoming.some((m,i)=>turns[i]?.id!==m.messageId) ||
              turns[batch.length]?.id!==thread.previousId)return;
            return resumeQuote(turns.filter(t=>+t.createdAt>=since),policy.config.history,batch.length);
          };
          const recalled=await recover();
          if(recalled && !await prisma.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}})){
            codes=[recalled.code];
            recheckMemory=async()=>JSON.stringify(await recover())===JSON.stringify(recalled);
          }
        }
        if(codes.length && (batch.length>1 || recheckMemory || details.fulfillment || codes.length>1)){
          const stored:Cart={...prior,choices:codes,quantity:details.quantity};
          if(details.fulfillment){
            stored.delivery=details.fulfillment==="shipping"?"delivery":"pickup";
            stored.deliverySet=true;
            stored.destination=details.destination;
          }
          if(codes.length>1)answer={kind:"ask",cart:stored,
            text:"¿Qué modelo quieres para "+details.quantity+" "+(details.quantity===1?"unidad":"unidades")+"? "+codes.map((c,i)=>(i+1)+". "+c).join(" · ")};
          else answer=await planCart(prisma,channel,details.quantity+" unidades",number,stored,[],policy.config);
        }
      }
      const refinement = !prior.webOrder && (prior.choices?.length || offered.length) && batch.length>1
        ? quoteFollowup(batch) : undefined;
      const contextual = isLast && thread.previousBot && !prior.webOrder && !prior.box &&
        !prior.technicalChoice && !prior.detailChoice && ["ask","select"].includes(previous.kind)
        ? replyInContext(thread.previousText,batch,prior.choices?.length ?? 0,prior.compare) : undefined;
      if(!prior.webOrder && !prior.box && !prior.choices?.length && !offered.length &&
        policy.config.interpretNames && policy.config.history>0 && !confirming){
        const previousText=thread.previousRequest;
        const repeat=recentOffer && thread.previousBot && batch.length===1 && previousText &&
          !policy.config.rules.some(r=>(" "+words(previousText)+" ").includes(" "+words(r.phrase)+" ")) &&
          /^(?:ya te dije|ya le dije|ya te lo dije)$/.test(words(raw));
        const recovered=repeat ? quoteSubject(previousText!) :
          splitStockQuery(batch) ?? (batch.length>=2 && batch.length<=3 ? quoteSubject(batch.join(" ")) : undefined);
        if(recovered)answer=await planCart(prisma,channel,recovered,number,{},[],policy.config);
        if(!answer && repeat && policy.config.training?.behavior?.clarification!=="review")
          answer={kind:"ask",cart:{},text:"Disculpa, no pude identificar el modelo con certeza. ¿Me compartes una foto de la etiqueta para verificarlo?"};
        if(!answer && channel==="MESSENGER" && thread.incoming.length===2 && earlier.files.length===1 &&
          earlier.files[0].kind==="IMAGE" && !earlier.text && +earlier.receivedAt>=since &&
          +latest.receivedAt- +earlier.receivedAt<120000 && !protectedInquiry(raw) &&
          policy.config.training?.behavior?.clarification!=="review"){
          const ask=modelClarification(raw);
          if(ask)answer={kind:"ask",cart:{},text:ask};
          else if(/^(?:este|esta) es (?:el|la) que quiero pedir$/.test(words(raw)))
            answer={kind:"ask",cart:{},text:"Para preparar tu pedido, ¿qué modelo o código aparece en la foto y cuántas unidades deseas?"};
        }
      }
      if (!answer && contextual) answer = await planCart(prisma,channel,contextual,number,prior,[],policy.config);
      const split =
        thread.incoming.length === 2 &&
        !earlier.files.length &&
        +latest.receivedAt - +earlier.receivedAt <= 90000 &&
        +earlier.receivedAt >= since &&
        !policy.config.rules.some((r) =>
          (" " + words(earlier.text) + " ").includes(" " + words(r.phrase) + " "),
        ) &&
        !/[-+−%/@]|\d[.,]\d/.test(raw) &&
        followQuantity(normalizeRequest(raw));
      if(!answer && isLast && thread.previousBot && previous.kind==="ask" && batch.length)
        answer=await technicalReply(prisma,channel,number,thread.previousText,batch,prior,policy.config);
      if (!answer && isLast && thread.previousBot && thread.incoming.length===1 &&
        ["ask","select","summary"].includes(previous.kind) &&
        (affirmative(raw) || prior.cameraChoice || prior.proposedQty || /^s[ií]+[,! ]+\d/i.test(raw.trim()))) {
        answer=await continueNegotiation(prisma,channel,raw,number,prior,thread.previousText,policy.config);
      }
      if (!answer && isLast && thread.previousBot && thread.incoming.length===1 &&
          ["ask","select"].includes(previous.kind)) {
        answer=await quoteReply(prisma,chat,raw,thread.previousText,number,previous.payload as Cart,policy.config);
      }
      if (!answer && camera) {
        answer = await planCart(prisma,channel,"precio de cámara para niños",number,{},[],policy.config);
      } else if (
        !answer && !prior.technicalChoice && split &&
        !confirming &&
        !/[\d]{7}|(?:pago|pague|abono|confir|cancel|reclam|transfer|envio|^no\b)/i.test(words(earlier.text))
      ) {
        const item = await planCart(prisma, channel, earlier.text, number,{},[],policy.config);
        if (
          item?.cart.choices?.length === 1 ||
          (item?.kind === "summary" && item.cart.webOrder?.items.length === 1)
        )
          answer = await planCart(prisma, channel, raw, number, item.cart,[],policy.config);
        else if (item?.kind === "select") answer = { ...item, cart: { ...item.cart, quantity: split } };
        else return false;
      } else if(!answer) {
        const pick=isLast && previous.kind==="select" && thread.previousBot && batch.length===1 &&
          /^Foto [123] · /.test(thread.previousText) ? quotedPosition(raw,prior.choices?.length??0) : undefined;
        answer = await planCart(prisma, channel, pick ?? refinement ?? raw, number, prior, offered,policy.config);
        // A specification or an answer to a numbered technical question is
        // never consent to put a product in a cart.
        if (prior.technicalChoice && answer?.kind==="summary" && !prior.webOrder)
          answer={kind:"ask",text:"¿Qué modelo quieres cotizar? Dime el código o el nombre para verificar la ficha antes de preparar el pedido.",cart:{}};
      }
    } catch (error) {
      if (!(error instanceof WebOrderConflict)) throw error;
      answer = {
        kind: "stop",
        cart: {},
        text: error.message + " No pagues todavía. Indícame el producto y la cantidad para recalcular.",
      };
    }
  }
  if (!answer) return false;
  // Only a verified question can change. Never learn prices, links, transfer
  // instructions or confirmations from a previous conversation.
  if (!stockReply && policy.config.training?.behavior?.coaching!==false && !prior.webOrder && !prior.choices?.length && !offered.length && policy.config.tone!=="formal") {
    if(answer.kind==="ask")answer.text=await learnedClosing(channel,policy.config,answer.text);
    if (answer.kind === "notice" && (answer.text.startsWith("Aquí tienes el catálogo ") || answer.text.startsWith("Aquí tienes nuestro catálogo "))) {
      const prompt = chooseStep(await salesLessons(channel), "catalogo", ["modelo"]);
      if (prompt) answer.text = answer.text.startsWith("Aquí tienes nuestro catálogo ")
        ? answer.text.replace(/¿Qué producto buscas\?$/,()=>prompt)
        : answer.text.replace(/¿Qué (?:producto|modelo) (?:buscas|quieres cotizar)\?$/,()=>prompt);
    } else if (
      answer.kind === "ask" &&
      !answer.cart.choices?.length &&
      /^¿Qué producto quieres/.test(answer.text)
    ) {
      const topic = /precio|mayor|cuanto/.test(words(raw)) ? "precio" : "compra";
      answer.text = chooseStep(await salesLessons(channel), topic, ["modelo"]) || answer.text;
    }
  }
  const order = answer.kind === "pay" ? answer.cart.webOrder : undefined;
  if (answer.text.includes("https://tiendavirtualsuper.com/catalogo") && policy.config.catalog === "advisor")
    return false;
  const needsQuote = !!order?.shippingPending;
  if (order && !needsQuote && !policy.config.images) return skip("policy");
  if (order)
    answer.text = needsQuote
      ? deliveryReply(order.number, !!order.note)
      : sheetCaption(order) +
        "\nEnvía aquí la foto o el PDF del comprobante con el número de pedido. El equipo verificará el abono.";
  if (!answer.text || answer.text.length > 1000) return skip("invalid-answer");
  let uploaded: Awaited<ReturnType<typeof io.upload>> | undefined;
  if (order && !needsQuote) uploaded = await io.upload(channel);
  const intentPhoto = photoIntent(raw);
  const allowPhotos =
    !order &&
    policy.config.images &&
    policy.config.matchPhoto &&
    ["ask", "select", "summary"].includes(answer.kind);
  const stockPhotos = stockReply && (!prior.noPhotos || intentPhoto === "request");
  const photos = stockReply ? (stockPhotos ? stockReply.photos : []) :
    allowPhotos ? await salesPhotos(answer, raw, prior).catch(() => []) : [];
  const options = await Promise.all(selectionCards(answer,photos).map(async card => {
    const file = card.photo ? await io.products(channel,[card.photo]).catch(()=>undefined) : undefined;
    return {text:card.text, file};
  }));
  const separate = options.some(o=>o.file);
  // The comparison sheet labels each photo with the code next to its price.
  if (photos.length && (stockReply || answer.kind !== "select")) uploaded = await io.products(channel, photos).catch(() => undefined);
  if (allowPhotos && intentPhoto === "request" && !uploaded && !separate && answer.text.length <= 920) {
    answer.text += "\nNo pude adjuntar la foto verificada de este modelo.";
  }
  const again = await io.read(chat);
  if (
    !again?.enabled ||
    again.inboxId !== thread.inboxId ||
    again.address !== thread.address ||
    again.incoming[0]?.messageId !== messageId ||
    again.incoming[0].text !== raw ||
    again.incoming.length !== thread.incoming.length ||
    again.incoming.some(
      (msg, i) => msg.messageId !== thread.incoming[i].messageId || msg.text !== thread.incoming[i].text ||
        (channel==="MESSENGER" && JSON.stringify(msg.files)!==JSON.stringify(thread.incoming[i].files)),
    ) ||
    again.previousId !== thread.previousId ||
    again.previousRequest !== thread.previousRequest ||
    (recheckMemory && !await recheckMemory()) ||
    Date.now() - +latest.receivedAt >= 120000 ||
    (await currentPolicy(channel)).revision !== policy.revision ||
    (await enabledFrom(channel)) !== since ||
    !(await io.enabled())
  )
    return skip("changed");
  if (
    !stockReply && (uploaded?.products || separate) &&
    JSON.stringify(await salesPhotos(answer, raw, prior)) !== JSON.stringify(photos)
  )
    return skip("changed");
  if (stockReply) {
    const fresh = await socialStockReply(raw,policy.config);
    if (!fresh || fresh.text !== stockReply.text || JSON.stringify(fresh.photos) !== JSON.stringify(stockReply.photos) ||
        again.hadAgent || await prisma.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}}) ||
        await prisma.astraHandoff.findFirst({where:{...chat,closedAt:null}})) return skip("changed");
  }
  const planned = answer;
  const { kind, cart, text } = planned;
  const parts = separate ? options : [{text,file:uploaded}];
  const photoOnly = (kind === "ask" || kind === "select") && !cart.compare && !planned.optionNote &&
    galleryIntro(raw, text, photos.map(p => p.code), cart.quantity);
  if (photoOnly && parts.some(part => !part.file?.products?.length)) return skip("invalid-answer");
  const shownThrough = (count:number) => [...new Set([...(prior.shown ?? []),
    ...parts.slice(0,count).flatMap(p=>p.file?.products?.map(image=>image.url)??[])])].slice(-12);
  const reserved = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${channel + ":" + conversationId}, 31))`;
    if (await tx.astraCheckout.findUnique({ where: { id } })) return false;
    const draft = await tx.astraDraft.findUnique({
      where: { channel_conversationId_messageId: { ...chat, messageId } },
    });
    if (draft && draft.state !== "running") return false;
    if (
      await tx.astraHandoff.findFirst({
        where: {
          ...chat,
          closedAt: null,
          OR: [{ kind: {in:["carton","technical"]} }, {kind:"pickup_shipping",OR:[{orderId:null},{sale:{order:{status:"PAID"}}}]}, { sale: { order: { status: "PENDING" } } }],
        },
      })
    )
      return false;
    if (order) {
      const check = await tx.astraCheckout.findFirst({ where: chat, orderBy: { createdAt: "desc" } });
      if (
        check?.id !== previous?.id ||
        check?.kind !== "summary" ||
        (!uploaded && !needsQuote) ||
        (await tx.astraSale.findFirst({ where: { ...chat, order: { status: "PENDING" } } }))
      )
        return false;
      await verifyOrder(tx, order, order.number);
    }
    if (kind === "summary") {
      await numberChatSummary(tx,planned,"social-summary:"+id,prior.webOrder?.number);
      if (!separate) parts[0].text = planned.text;
    }
    const payload = {
      ...cart,
      ...(allowPhotos
        ? {
            shown: shownThrough(parts.length),
            noPhotos: intentPhoto === "avoid" || (!!prior.noPhotos && intentPhoto !== "request"),
          }
        : {}),
      ...(kind === "ask" && cart.choices?.length && /S\/\s*\d/.test(text) ? { quoted: true } : {}),
      ...(order ? { ...(needsQuote ? {} : { sheetVersion }), summaryId: previous!.id } : {}),
    } as unknown as Prisma.InputJsonObject;
    await tx.astraCheckout.create({ data: { id, ...chat, messageId, kind, payload, status: "sending" } });
    if (order) {
      const created = await createChatOrder(tx, order, {
        ...chat,
        receiptId: id,
        createdAt: new Date(),
        webOffer: true,
        hadAgent: again.hadAgent,
        name: again.name,
        phone: phone(again.address),
      });
      // Persist the request with the order before contacting the messaging provider.
      if (needsQuote)
        await tx.astraHandoff.create({ data: { id, ...chat, kind: "shipping", orderId: created.id } });
      return { orderId: created.id };
    }
    if (kind === "carton" || kind==="technical") await tx.astraHandoff.create({ data: { id, ...chat, kind } });
    return { orderId: null };
  });
  if (!reserved) return skip("changed");
  let outgoingId: string | undefined;
  let sent = 0;
  try {
    let target = again;
    let key = id;
    for (const [index,part] of parts.entries()) {
      if (index) {
        let latestThread = await io.read(chat);
        // Messenger can acknowledge the POST before the outgoing message
        // appears in history. Only retry the read while the old tail remains.
        for (const delay of [300,700]) {
          if (channel!=="MESSENGER" || !latestThread?.enabled || latestThread.lastId !== target.lastId) break;
          await new Promise(resolve=>setTimeout(resolve,delay));
          latestThread = await io.read(chat);
        }
        if (!latestThread?.canNotify || latestThread.lastId !== outgoingId ||
          latestThread.previousId !== outgoingId || latestThread.incoming.length ||
          latestThread.inboxId !== again.inboxId || latestThread.address !== again.address ||
          (channel==="MESSENGER" && !latestThread.enabled) ||
          Date.now() - +latest.receivedAt >= 120000 || !(await io.enabled()) ||
          (await enabledFrom(channel)) !== since || (await currentPolicy(channel)).revision !== policy.revision) break;
        target = {...latestThread,previousOptionKey:key};
        key = receiptKey(id,"option",String(index+1));
      }
      const posted = await io.post(target,photoOnly ? "" : part.text,key,part.file);
      if (!posted) break;
      sent++;
      outgoingId = posted;
    }
  } finally {
    turnTrace(job,"sale",started,"checkout",sent===parts.length?"accepted":sent?"partial":"unknown",planned);
    await prisma.$transaction(async (tx) => {
      await tx.astraCheckout.update({
        where: { id },
        data: { outgoingId, status: outgoingId ? "accepted" : "unknown",
          ...(sent && sent < parts.length ? {payload:{
            ...cart,choices:cart.choices?.slice(0,sent),shown:shownThrough(sent),compare:false,
          } as unknown as Prisma.InputJsonObject} : {}) },
      });
      const task = { ...chat, id, name: again.name };
      if (kind === "carton" || kind==="technical") await queueAdvisor(tx, { ...task, kind });
      if (needsQuote && reserved.orderId)
        await queueAdvisor(tx, { ...task, kind: "shipping", orderId: reserved.orderId });
    });
    if ((needsQuote || kind === "carton" || kind==="technical") && channel === "MESSENGER" && io === salesIO)
      await disableSocialBot("messenger", conversationId, "super-bot:" + id).catch(() => undefined);
  }
  if (proofOrderId && outgoingId) await publishReceiptNotice(proofOrderId, channel, conversationId);
  return true;
}

export async function notifySales(io = salesIO) {
  const rows = await prisma.astraCheckout.findMany({
    where: { status: "queued", kind: { in: ["paid", "cancel", "balance"] } },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  for (const row of rows) {
    const { channel, conversationId, id } = row;
    if (channel !== "MESSENGER" && channel !== "WHATSAPP") continue;
    const payload = row.payload as { orderId: string; content: string; advisorId?: string; proofId?: string; ackId?: string };
    const claimed = await prisma.astraCheckout.updateMany({
      where: { id, status: "queued" },
      data: { status: "checking" },
    });
    if (!claimed.count) continue;
    let status = "manual",
      outgoingId: string | undefined;
    try {
      const since = await enabledFrom(channel);
      if (
        !since ||
        since > +row.createdAt ||
        Date.now() - +row.createdAt > 600000 ||
        !(await io.enabled()) ||
        !(await currentPolicy(channel)).config.enabled
      )
        continue;
      const thread = await io.read({ channel, conversationId });
      const advisorId = row.kind==="paid" && id==="shop-status-paid-"+payload.orderId ? payload.advisorId : undefined;
      if (!thread || (!advisorId && !thread.canNotify) || !thread.lastCustomer || Date.now() - +thread.lastCustomer >= day) continue;
      if (row.kind === "balance") {
        if (!payload.ackId || thread.lastId !== payload.ackId || id !== "shop-status-balance-" + receiptKey(payload.orderId, payload.proofId ?? "")) continue;
        const notice = await receiptNotice(payload.orderId, channel, conversationId);
        if (!notice || notice.latest.id !== payload.proofId || notice.content !== payload.content ||
            +notice.latest.receivedAt < since || Date.now() - +notice.latest.receivedAt > 600000) continue;
        status = "unknown";
        outgoingId = await io.post(thread, notice.content, id);
        if (outgoingId) status = "accepted";
        continue;
      }
      const valid = await prisma.order.findFirst({
        where: {
          id: payload.orderId,
          isTest: false,
          status: row.kind === "paid" ? { in: ["PAID", "SHIPPED", "DELIVERED"] } : "CANCELED",
          astraSale: {
            channel,
            conversationId,
            ...(row.kind === "paid" ? { confirmedAt: { not: null }, settlementKey: { not: null } } : {}),
          },
        },
      });
      if (!valid) continue;
      if (advisorId && (!await ownsPaymentChat(prisma,channel,conversationId,advisorId) ||
        !await prisma.orderReview.findFirst({where:{orderId:payload.orderId,actorId:advisorId,action:"PAYMENT_CONFIRMED"}}))) continue;
      status = "unknown";
      outgoingId = advisorId ? await io.post(thread,payload.content,id,undefined,undefined,
        {assignedUserId:advisorId,paidOrder:payload.orderId}) : await io.post(thread, payload.content, id);
      if (outgoingId) status = "accepted";
    } catch {
      /* Leave uncertain notifications visible to staff. */
    } finally {
      await prisma.astraCheckout.update({ where: { id }, data: { status, outgoingId } });
    }
  }
}
