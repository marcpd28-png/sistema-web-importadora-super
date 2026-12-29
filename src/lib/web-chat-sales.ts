import { shalomTransferOffer } from "./delivery-quote";
import { ceiling } from "./store-consultation";
import {useWebTools, webToolPlan, verifyWebPlan, type Inquiry} from "./astra-web-tools";
import { technicalTopic } from "./astra-product-facts";
import { webProductQuestion } from "./web-product-question";
import { turnTrace } from "./astra-turn-trace";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { readMessageReply } from "./message-reply";
import { webIdentity, withoutLegacyWebContact } from "./web-inbox";
import { WebOrderConflict } from "./web-order-service";
import { storedWebOrder } from "./web-order";
import { issuePaymentSheet,sheetPrefix } from "./astra-payment-sheet";
import { receiptKey } from "./astra-collection";
import { numberChatSummary } from "./chat-order-series";
import { registerChatOrder } from "./astra-sale-order";
import { webHandoff,queueAdvisor } from "./astra-handoff";
import { cartCategory,planCart,orderConfirmation,type Cart,type Answer } from "./astra-chat-cart";
import { affirmative,continueNegotiation } from "./astra-affirmative";
import { quoteReply } from "./astra-quote-reply";
import { technicalReply } from "./astra-negotiation";
import { defaults,policySchema,words } from "./astra-policy";
import { matchRule } from "./astra-training";
import { normalizeRequest,protectedInquiry,priceRequest,windowMs,commercialWindowMs } from "./astra-sales-context";
import { recentCompanion } from "./astra-catalog-context";
import { provinceQuestion } from "./astra-brief-offer";
import {colorReply} from "./astra-quote-context";
import {fanPower,quoteOnly,shortPriceQuestion,webQuoteRequest} from "./web-quote-request";
import { galleryIntro, gallerySelection, validGalleryCodes } from "./web-catalog";
import { approvedLesson } from "./astra-lesson-store";
import { correctedCatalogSearch } from "./astra-sales-resolution";
import { salesPhotos, requestedGallery, convertibleFanCodes, relatedModelPhotos, scopedGallery, lockWebPhotoStock, exactStockGallery, soldOutByCode } from "./astra-sales-photos";
import type { ProductPhoto } from "./astra-product-delivery";
import { catalogPhotoCode } from "./telegram-product-image";
import { webBrowseSubject, savedGalleryFilter } from "./astra-catalog-search";
import { photoIntent } from "./astra-photo-request";
import { asksUnits, readQuantityTarget, unitReply } from "./astra-quantity-context";
import { commercialIntent, readCommercial, startCommercial, type Commercial } from "./astra-commercial-memory";
import { isAlbumPrompt } from "./astra-photo-sequence";
import {behavior} from "./astra-training";

const channel="WEB" as const;
const hour=3600000;

// A plain quoted message is still a normal turn, not a product form or a gallery request.
function turnContext(metadata: Prisma.JsonValue | null) {
  return metadata && typeof metadata === "object" && Object.keys(metadata).length === 1 && readMessageReply(metadata)
    ? null : metadata;
}

// Use the existing web session and order ledger. No social provider, phone
// number or external address is accepted from the visitor.
export async function webChatSale(conversationId:string,messageId:string,receivedAt:Date){
  const started=Date.now();
  let saved: Answer | undefined;
  const chat={channel,conversationId};
  const id=receiptKey(channel,conversationId,messageId);
  if(!/^web_[a-f0-9]{64}$/.test(conversationId) || !/^shop:[a-z0-9_-]+:0$/i.test(messageId)
    || Date.now()- +receivedAt>=120000)return false;
  // External planning must never hold the conversation lock. Re-enter the same
  // checks afterwards so a newer message or a human takeover always wins.
  let inquiry:Inquiry|undefined;
  let plan:Awaited<ReturnType<typeof webToolPlan>>;
  let productQuestion:{code:string; text:string; images:boolean; revision:number}|undefined;
  let productAnswer:string|undefined;
  const perform=async(planned:boolean)=>prisma.$transaction(async tx=>{
    const state=await lockWebChat(tx,conversationId);
    if(await tx.astraCheckout.findUnique({where:{id}}))return true;
    if(!state?.botEnabled || state.assignedUserId || state.status!=="REQUIERE_ASESOR")return false;
    const control=await tx.astraDeliveryChannel.findUnique({where:{channel}});
    if(!control?.enabledFrom || receivedAt<control.enabledFrom ||
      !(await tx.storeSettings.findUnique({where:{id:1},select:{botMasterSwitch:true}}))?.botMasterSwitch)return false;
    const revision=await tx.astraPolicy.findFirst({where:{channel},orderBy:{revision:"desc"}});
    const policy=revision?policySchema.safeParse(revision.config).data:defaults;
    if(!policy?.enabled || !policy.interpretNames || !policy.history)return false;
    const log=await tx.shopAssistantLog.findUnique({where:{id:messageId.slice(5,-2)},select:{sessionId:true,intent:true,userMessage:true}});
    if(!log?.sessionId || log.intent!=="web-astra" || webIdentity(log.sessionId,"").conversationId!==conversationId)return false;
    const messages=await tx.chatMessage.findMany({where:{conversationId,...withoutLegacyWebContact},orderBy:[{createdAt:"desc"},{id:"desc"}],
      take:policy.history+1,select:{id:true,createdAt:true,direction:true,senderType:true,status:true,content:true,messageType:true,metadata:true}});
    const [last,...history]=messages;
    if(!last || last.id!==messageId || last.senderType!=="CUSTOMER" || last.direction!=="INBOUND" ||
      last.messageType!=="TEXT" || ["failed","deleted"].includes(last.status??"") ||
      last.content!==log.userMessage || last.createdAt<control.enabledFrom || Date.now()- +last.createdAt>=120000)return false;
    const raw=last.content.trim(),q=normalizeRequest(raw);
    const meta=turnContext(last.metadata);
    const selectedCodes=meta && typeof meta==="object" && "galleryCodes" in meta &&
      validGalleryCodes(meta.galleryCodes) ? meta.galleryCodes : undefined;
    if(meta && !selectedCodes){
      if(typeof meta!=="object" || !("productQuestionCode" in meta) ||
        typeof meta.productQuestionCode!=="string" || !meta.productQuestionCode || meta.productQuestionCode.length>64 ||
        !raw || raw.length>160 || matchRule(policy,raw) || policy.catalog==="advisor" ||
        behavior(policy).clarification==="review" ||
        await tx.astraHandoff.findFirst({where:{...chat,closedAt:null}}) ||
        await tx.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}}))return false;
      const current={code:meta.productQuestionCode,text:raw,images:policy.images,revision:revision?.revision??0};
      const sold = await soldOutByCode(current.code, tx,
        policy.images && policy.matchPhoto && photoIntent(raw)!=="avoid" ? policy.products : 0);
      if(!sold && !planned){productQuestion=current;return false;}
      if(!sold && (!productAnswer || JSON.stringify(productQuestion)!==JSON.stringify(current)))return false;
      if(sold && !await lockWebPhotoStock(tx, sold.photos, sold.check))return false;
      const text = sold?.text ?? productAnswer!;
      const choices = sold ? sold.photos.map(p => p.code) : [current.code];
      const kind = sold?.photos.length ? choices.length > 1 ? "select" : "ask" : "notice";
      const payload = {choices, ...(sold ? {shown:sold.photos.map(p=>p.url)} : {})};
      const createdAt=new Date(Math.max(Date.now(),+last.createdAt+1));
      const outgoingId="astra-web-"+id;
      await sendText(tx,conversationId,outgoingId,text,createdAt,undefined,sold ? false : undefined);
      if (sold) await sendPhotos(tx,conversationId,outgoingId,createdAt,sold.photos);
      await tx.conversation.update({where:{id:conversationId},data:{status:"ESPERANDO_CLIENTE",lastMessageAt:createdAt,unreadCount:0}});
      await tx.astraCheckout.create({data:{...chat,id,messageId,kind,payload,
        outgoingId,createdAt,status:"accepted"}});
      saved={kind,text,cart:payload};
      return true;
    }
    const confirming=orderConfirmation(raw);
    if(!raw || !q || matchRule(policy,raw) || (!confirming && protectedInquiry(raw) && !/^(?:cancelar|cancela|anula) (?:el |mi )?pedido$/.test(q)) ||
      /\b(?:yape|plin|deposito|abono|asesora?|posventa|garantia|reclamo|voucher|comprobante|transferencia)\b/.test(q))return false;
    if(await tx.astraHandoff.findFirst({where:{...chat,closedAt:null}}) ||
      await tx.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}}))return false;
    let before=history.find(m=>(!selectedCodes || m.direction==="OUTBOUND") &&
      (m.messageType!=="IMAGE" || m.senderType!=="BOT" || !m.id.startsWith("astra-") || m.id.startsWith(sheetPrefix)));
    // Keep the short-message guard for real inbound messages. The first
    // contact form is identified by its log, never by matching customer text.
    if (history.length===1 && before?.direction==="INBOUND" && before.id.startsWith("shop:") &&
        await tx.shopAssistantLog.findFirst({where:{id:before.id.slice(5,-2),sessionId:log.sessionId,intent:"web-contact"},select:{id:true}}))
      before=undefined;
    // A late "precio" can still refer to a recent unanswered text. This
    // extends only the context window, never the deadline to send the reply.
    const contextMs=shortPriceQuestion(raw) ? windowMs : 120000;
    const burst=!selectedCodes && before?.direction==="INBOUND" && +last.createdAt- +before.createdAt<contextMs;
    let technical=technicalTopic(raw)?raw:undefined;
    let request=webQuoteRequest([raw]);
    let repeatPrices=false;
    if(burst){
      const inputs=[raw];
      const pictures:string[]=[];
      for(const [i,m] of history.entries()){
        if(m.direction!=="INBOUND" || +last.createdAt- +m.createdAt>=contextMs) {
          before=m;
          break;
        }
        if(m.senderType!=="CUSTOMER" || m.createdAt<control.enabledFrom ||
           turnContext(m.metadata) || !/^shop:[a-z0-9_-]+:0$/i.test(m.id) || ["failed","deleted"].includes(m.status??"") ||
           matchRule(policy,m.content))return false;
        if(i===history.length-1 && history.length===policy.history)return false;
        if(m.messageType==="IMAGE" && policy.images && policy.matchPhoto && fanPower(q) &&
           m.content==="Foto de producto" && /^shop:photo-[a-f0-9]{64}:0$/.test(m.id) && pictures.length<3){
          pictures.push(m.id);
          before=undefined;
          continue;
        }
        if(m.messageType!=="TEXT")return false;
        if(m.content==="Compartí mis datos de contacto." && i===history.length-1 &&
          await tx.shopAssistantLog.findFirst({where:{id:m.id.slice(5,-2),sessionId:log.sessionId,intent:"web-contact"},select:{id:true}})){
          before=undefined;
          break;
        }
        inputs.unshift(m.content);
        before=undefined;
      }
      request=webQuoteRequest(inputs);
      if(technical && !request && !pictures.length && inputs.length<=3 && inputs.every(m=>!protectedInquiry(m))){
        const combined=inputs.join(" ");
        if(!technicalTopic(combined))return false;
        technical=combined;
      }else if(!request){
        if(pictures.length || inputs.length>4 || !shortPriceQuestion(raw) ||
           !inputs.every(text=>shortPriceQuestion(text) || /^(?:quiero|deseo) comprar$/.test(normalizeRequest(text))))return false;
        repeatPrices=true;
      }
      if(pictures.length){
        if(!request?.watts || await tx.astraProof.findFirst({where:{...chat,messageId:{in:pictures}}}))return false;
        request={clarification:"Para identificar el ventilador de "+request.watts+" W de las fotos, ¿qué marca o modelo figura en la etiqueta?"};
      }
    }
    // Resume an older offer through live catalog validation, never the checkout receipt.
    if (!burst && !selectedCodes && before?.senderType==="BOT" && before.direction==="OUTBOUND" &&
        before.createdAt>=control.enabledFrom && +last.createdAt- +before.createdAt>=windowMs &&
        +last.createdAt- +before.createdAt<commercialWindowMs && commercialIntent(raw) &&
        before.metadata && typeof before.metadata==="object" &&
        (!("proposal" in before.metadata) || +last.createdAt- +before.createdAt>=hour) &&
        ("commercial" in before.metadata || "quantityFor" in before.metadata))return false;
    const bot=before?.senderType==="BOT" && before.direction==="OUTBOUND" && ["sent","read"].includes(before.status ?? "") &&
      before.id.startsWith("astra-") && before.messageType==="TEXT" && before.createdAt>=control.enabledFrom &&
      +last.createdAt- +before.createdAt<hour?before:undefined;
    if(bot && isAlbumPrompt(bot.content))return false;
    const prior=bot && await tx.astraCheckout.findFirst({where:{...chat,outgoingId:bot.id,status:"accepted"}});
    const cart:Cart & {storeMemory?:{before?:string[];budget?:number;color?:string}}=prior && ["ask","select","summary","notice","reminder"].includes(prior.kind)?prior.payload as Cart:{};
    if(cart.webOrder || cart.box || cart.technicalChoice || cart.detailChoice || cart.cameraChoice ||
       behavior(policy).clarification==="review" || before?.senderType==="AGENT"){
      if(burst)return false;
      request=undefined;
    }
    if(confirming && (!prior || prior.kind!=="summary" || !storedWebOrder(cart)))return false;
    const quantityAnswer = bot && !burst && !selectedCodes && asksUnits(bot.content) && unitReply(raw);
    if(bot && !burst && !selectedCodes && !cart.webOrder && !cart.box && !cart.technicalChoice &&
        !cart.detailChoice && !cart.cameraChoice && !cart.pendingUnits && !cart.compare &&
        +last.createdAt- +bot.createdAt<windowMs && !repeatPrices &&
        !/^(?:y )?(?:el precio|precio|cuanto cuesta|cuanto sale)$/.test(words(raw)) && commercialIntent(raw) &&
        bot.metadata && typeof bot.metadata==="object" && "commercial" in bot.metadata){
      const memory=readCommercial(bot.metadata.commercial);
      if(memory && (!quantityAnswer || memory.budget || memory.destination || memory.pickup || memory.color ||
          memory.rejected.length || memory.quantity))return false;
    }
    // Keep existing carts in checkout. Let the verified quote resolver handle
    // missing or conflicting selections instead of picking a gallery position.
    if (quantityAnswer && !cart.webOrder && !cart.box) {
      if (prior && cart.choices?.length !== 1) return false;
      if (!prior && +last.createdAt - +bot.createdAt >= windowMs) return false;
    }
    if(!prior && !burst && !quantityAnswer && await approvedLesson("WEB",raw,policy,tx))return false;
    if(!prior && !burst && !selectedCodes && !quantityAnswer && !request &&
      policy.interpretNames && policy.catalog!=="advisor" && policy.training?.behavior?.clarification!=="review" &&
      await (await import("./astra-semantic")).semanticReady(raw))return false;
    const offered=bot && !prior && +last.createdAt- +bot.createdAt<900000 && /S\//.test(bot.content) &&
      !/\b(?:agotado|alternativa|pedido|pago)\b/.test(words(bot.content)) ?
      [...new Set([...bot.content.matchAll(/\(([A-Z0-9_-]{2,36})\)(?=\s*(?:a|·)?\s*S\/)/gi)].map(m=>m[1]))]:[];
    if (quantityAnswer && !prior) {
      const target = readQuantityTarget(bot.metadata && typeof bot.metadata === "object" &&
        "quantityFor" in bot.metadata ? bot.metadata.quantityFor : undefined);
      if (offered.length !== 1 || (target && (target.code !== offered[0] ||
          !await tx.product.findFirst({ where: { id: target.id, code: target.code }, select: { id: true } })))) return false;
    }
    // Leave questions, ambiguous references and multimedia to the verified
    // resolver. Start a cart only for commercial intent or an existing offer.
    // A follow-up may arrive several minutes after an unrecognised photo.
    // Reuse only a named model, never an amount, a selection or order consent.
    const subject = !prior && !offered.length && priceRequest(raw)==="precio" && recentCompanion(
      history.filter(m=>m.createdAt>=control.enabledFrom! && +last.createdAt- +m.createdAt<windowMs)
        .reverse().map(m=>({
          role:m.senderType==="CUSTOMER" && m.direction==="INBOUND" && ["TEXT","IMAGE"].includes(m.messageType) ? "user"
            : m.senderType==="BOT" && m.messageType==="TEXT" && ["sent","read"].includes(m.status??"") ? "assistant" : "stop",
          text:m.content,
        })));
    let recommendation:Answer|undefined;
    let specReply=false;
    const canCheckStock = !quantityAnswer && !burst && !request?.place && !request?.clarification && !request?.watts && !request?.modelName && !confirming && !cart.webOrder && !cart.box &&
      !cart.pendingUnits && !cart.quantity && !cart.technicalChoice && !cart.detailChoice && !cart.cameraChoice &&
      before?.senderType!=="AGENT" && behavior(policy).clarification!=="review" &&
      policy.catalog!=="advisor";
    const canBrowse = canCheckStock && policy.images && policy.matchPhoto &&
      (!cart.noPhotos || selectedCodes || photoIntent(raw)==="request") && photoIntent(raw)!=="avoid";
    let picks = canBrowse ? selectedCodes ?? gallerySelection(raw) : undefined;
    if(canBrowse && !picks){
      // A photo request may name a code made only of letters or a product family.
      const references=gallerySelection(raw,true);
      if(references && await tx.product.findFirst({where:{code:{in:references,mode:"insensitive"}},select:{id:true}}))
        picks=references;
    }
    if(selectedCodes && !picks)return false;
    if (canBrowse && !picks) picks = await convertibleFanCodes(q, tx);
    const moreModels = canBrowse && /^(?:y )?(?:(?:tienes?|tienen|hay|muestrame|quiero ver) )?(?:mas|otros) modelos(?: por favor)?$/.test(q);
    const browseSubject = canBrowse && !picks && !moreModels ? webBrowseSubject(raw) : undefined;
    const latestPhoto = moreModels && await tx.chatMessage.findFirst({
      where: { conversationId, direction:"OUTBOUND", senderType:"BOT",
        status:{in:["sent","read"]}, id:{startsWith:"astra-"}, createdAt:{gte:control.enabledFrom,lt:last.createdAt},
        OR:[{messageType:"IMAGE",mediaUrl:{startsWith:"/api/catalogo/fotos/"}},{messageType:"IMAGE",mediaUrl:{startsWith:"/api/telegram/product-image/"}},
          {messageType:"TEXT",metadata:{path:["galleryFilter"],string_contains:"|"}}] },
      orderBy:[{createdAt:"desc"},{id:"desc"}], select:{mediaUrl:true,metadata:true},
    });
    const anchor = latestPhoto && catalogPhotoCode(latestPhoto.mediaUrl);
    const scoped = await scopedGallery(tx,browseSubject,latestPhoto ? savedGalleryFilter(latestPhoto.metadata) : undefined,moreModels ? cart.shown : []);
    // Use the same products as this gallery. A cached list can predate an ERP
    // update. The corrected URL still requires a fresh in-stock storefront match.
    const correctedCatalog = scoped && !scoped.photos.length && browseSubject
      ? await correctedCatalogSearch(raw, policy, async () => scoped.catalog).catch(() => undefined) : undefined;
    const alternative = correctedCatalog && !correctedCatalog.text
      ? await scoped?.correctedAttribute(correctedCatalog.catalogSearch.corrected) : undefined;
    const galleryFilter=alternative?.filter ?? scoped?.filter;
    const requested = picks ? await requestedGallery(picks, tx, policy.products)
      : canCheckStock ? await exactStockGallery(raw, tx, canBrowse ? policy.products : 0) : undefined;
    const gallery = requested?.photos ?? alternative?.photos ?? scoped?.photos ?? (anchor ? await relatedModelPhotos(anchor,tx) : []);
    if (requested) {
      // Ordinal follow-ups refer to the photos that were actually sent.
      const choices=[...new Set(gallery.map(photo=>photo.code))];
      specReply=!choices.length;
      recommendation={kind:choices.length>1?"select":choices.length?"ask":"notice",text:requested.text,
        cart:{choices,shown:cart.shown}};
    } else if (galleryFilter && !gallery.length) {
      specReply=true;
      recommendation={kind:"notice",text:correctedCatalog?.text ?? "Por ahora no tengo fichas disponibles para esa búsqueda.",cart};
    }
    else if(moreModels){
      if (gallery.length) {
        recommendation={kind:"select",text:"Fotos del catálogo",cart:{...cart,choices:gallery.map(photo=>photo.code)}};
      } else {
        specReply=true;
        recommendation={kind:"notice",text:"¿De qué producto quieres ver más modelos?",cart};
      }
    } else if(galleryFilter && gallery.length){
      // Keep real choices for follow-up questions about the photos.
      recommendation={kind:"select", text:"Fotos del catálogo",
        cart:{choices:gallery.map(photo=>photo.code), shown:cart.shown}};
    }
    const previous=cart.choices?.length?cart.choices:offered;
    const follow = !burst && (prior?.kind==="select" || prior?.kind==="ask") &&
      /^(?:(?:que |cual es el )?precio(?: tiene)?|cuanto (?:cuesta|vale|sale)|(?:hay |tienes? )?stock|(?:que )?(?:caracteristicas|especificaciones|detalles)(?: tiene)?) (?:de |del |de la |el |la )?(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])(?: modelo| producto| opcion)?$/.exec(q);
    const ref = follow && previous[["pri","seg","ter","cua","qui"].indexOf(follow[1].slice(0,3))];
    const resolved = ref && /^[a-z]{1,8}-?\d{2,}[a-z0-9-]*$/i.test(ref)
      ? (/stock/.test(q) ? "Stock de " : /caracteristicas|especificaciones|detalles/.test(q)
          ? "Qué características tiene " : "Cuánto cuesta una unidad de ") + ref : undefined;
    const inquiryText = resolved ?? technical ?? raw;
    if(!recommendation&&(!burst||technical)&&!request&&!confirming&&!cart.webOrder&&!cart.box&&!cart.technicalChoice&&!cart.detailChoice&&!cart.cameraChoice&&
      !cart.pendingUnits&&!cart.quantity&&!cart.asking&&before?.senderType!=="AGENT"&&behavior(policy).clarification!=="review"&&
      policy.catalog!=="advisor"&&(!prior||["ask","select"].includes(prior.kind))&&useWebTools(inquiryText,normalizeRequest(inquiryText),previous)){
      const input={conversation:conversationId,id:messageId,message:inquiryText,previous,shipping:policy.shipping,
        before:cart.storeMemory?.before,preferences:{budget:cart.storeMemory?.budget,color:cart.storeMemory?.color},revision:String(revision?.revision??0)};
      if(!planned){inquiry=input;return false;}
      if(plan&&await verifyWebPlan(tx,plan,input)){
        specReply="spec" in plan || !plan.codes.length;
        recommendation={kind:plan.codes.length>1?"select":"ask",text:plan.text,cart:{...cart,choices:plan.codes.length?plan.codes:previous,compare:false}};
      }
    }
    const openingCategory = !prior && !offered.length && cartCategory(subject || q);
    const destination=request?.place ?? provinceQuestion(q);
    const standaloneColor=!prior && !offered.length && colorReply(q) && !history.some(m=>m.messageType==="IMAGE" && +last.createdAt- +m.createdAt<windowMs);
    const tattoo=/^(?:(?:busco|necesito|tienen|quiero|precio de) )?(?:una |la )?maquina (?:de |para )?(?:tatuar|tatuajes?|tattoo)$/.test(q);
    if(!recommendation && !request && !destination && !standaloneColor && !tattoo && !prior && !offered.length && !openingCategory && !/\b(?:quiero|deseo|llevo|comprar|necesito|cotizar|unidades|agrega|anade|precio|cuanto|tienen|busco|[a-z]{1,5}\d{2,6})\b/.test(q))return false;
    if(!prior && /^(?:quiero|deseo|busco|necesito|cotizar)?\s*\d+ ventiladores? (?:de )?(techo|pared|mesa|torre|pedestal)$/.test(q))return false;
    const number=cart.webOrder?.number ?? "P-"+id.slice(0,10).toUpperCase();
    let answer:Answer|undefined=recommendation;
    if(repeatPrices && bot && prior && +last.createdAt- +bot.createdAt<windowMs && cart.choices?.length){
      const fresh=await planCart(tx,channel,"Precio",number,{choices:cart.choices,noPhotos:cart.noPhotos,
        unavailableRobot:cart.unavailableRobot},[],policy);
      if(fresh && ["ask","select"].includes(fresh.kind) && !fresh.cart.webOrder && fresh.cart.choices?.length &&
          fresh.cart.choices.every(code=>cart.choices?.includes(code)))answer=fresh;
    }
    const verifiedQuote = request && !recommendation ? await quoteOnly(tx,request,number,cart,policy) : undefined;
    if(request && !recommendation)answer=verifiedQuote;
    if(burst && !answer && !destination)return false;
    if(!answer && destination && !cart.webOrder && !cart.box) {
      const reply=policy.shipping || "Enviamos a provincia por Shalom. 📦 " + shalomTransferOffer + " Pagas el flete al recoger en la agencia.";
      answer={kind:"notice",text:reply+" Para "+destination+", "+
        (cart.choices?.length||offered.length ? "¿qué distrito o agencia prefieres?" : "¿qué producto y cuántas unidades necesitas?"),
        cart:offered.length?{...cart,choices:offered}:cart};
    }
    if(tattoo && !cart.webOrder && !cart.box && !await tx.product.findFirst({
      where:{isVisible:true,stockUnits:{gt:0},unitPrice:{gt:1},OR:["tatu","tattoo"].map(term=>({name:{contains:term,mode:"insensitive" as const}}))},select:{id:true},
    }))answer={kind:"ask",cart:{},text:"No tengo una máquina de tatuajes con stock confirmado. ¿Tienes la marca, el modelo o una foto para buscarla?"};
    let reminder=false;
    if(bot && prior && !cart.webOrder && cart.choices?.length===1 && !cart.box &&
      /^(?:por favor )?(?:recuerdame|avisame|escribeme) (?:la cotizacion |el precio )?(?:en una hora|en 1 hora)$/.test(q)){
      const {followupWindow}=await import("./astra-resume-quote");
      reminder=behavior(policy).followup!=="off" && followupWindow(hour,new Date(Date.now()+hour),true,policy);
      answer={kind:"notice",cart,text:reminder?"Te recordaré la cotización en este chat en aproximadamente una hora.":
        "No puedo programar ese aviso para esa hora. Puedes volver a este chat y pedirme el precio actualizado."};
    }
    try{
      if(!answer && prior && bot && ["ask","select"].includes(prior.kind)){
        answer=await technicalReply(tx,channel,number,bot.content,[raw],cart,policy);
        if(!answer && affirmative(raw))answer=await continueNegotiation(tx,channel,raw,number,cart,bot.content,policy);
        if(!answer)answer=await quoteReply(tx,chat,raw,bot.content,number,cart,policy);
      }
      if(!answer)answer=await planCart(tx,channel,subject || raw,number,cart,offered,policy);
    }catch(e){
      if(!(e instanceof WebOrderConflict))throw e;
      answer={kind:"stop",text:e.message+" No pagues todavía. Revisemos la cotización.",cart:{}};
    }
    if(!answer || (answer.text.includes("/catalogo") && policy.catalog==="advisor"))return false;
    // Naming a category alone is never an order or a checkout confirmation.
    if(openingCategory && !scoped && (!["ask","select"].includes(answer.kind) || answer.cart.webOrder))return false;
    const namedModelReply = answer === verifiedQuote && Boolean(request?.modelName);
    const clarification = namedModelReply || (destination && answer.kind==="notice") ||
      ((request?.clarification || request?.watts || tattoo || standaloneColor || answer.cart.unavailableRobot) && answer.kind==="ask");
    if(!specReply && !clarification && !prior && !answer.cart.choices?.length && !answer.cart.webOrder && !answer.cart.technicalChoice &&
        !["technical","carton"].includes(answer.kind))return false;
    if(answer.kind==="summary" && cart.technicalChoice && !cart.webOrder)return false;
    if(["ask","select"].includes(answer.kind)&&!answer.cart.webOrder&&answer.cart.choices?.length){
      const before=previous.length && previous.join()!==answer.cart.choices.join()?previous.slice(0,5):cart.storeMemory?.before;
      const color=q.match(/\b(amarill[oa]|azul|verde|roj[oa]|negr[oa]|blanc[oa]|rosa|rosado|gris|naranja|morado|dorado|plateado|celeste)\b/)?.[1];
      const budget=/sin (?:tope|limite|presupuesto)/.test(q)?undefined:ceiling(raw)??cart.storeMemory?.budget;
      const memory={before,budget,color:color??cart.storeMemory?.color};
      if(before||budget||memory.color)Object.assign(answer.cart,{storeMemory:memory});
    }
    await numberChatSummary(tx,answer,"web-summary:"+id,cart.webOrder?.number);
    const createdAt=new Date(Math.max(Date.now(),+last.createdAt+1));
    const outgoingId="astra-web-"+id;
    let sentId=outgoingId;
    if(answer.kind==="pay"){
      const order=answer.cart.webOrder;
      if(!confirming || !order || !cart.deliverySet || !prior || prior.kind!=="summary" ||
        !order.items.length || order.items.some(i=>i.mode==="box"||i.priceCents<=100))return false;
      const replyTo = readMessageReply(last.metadata);
      await tx.chatMessage.update({where:{id:messageId},data:{metadata:{webOrder:order, ...(replyTo ? {replyTo} : {})}}});
      const sale=await registerChatOrder(tx,conversationId,messageId,order,createdAt);
      if(order.shippingPending){
        await webHandoff(tx,conversationId,id,true,{id:sale.id,number:order.number,destination:cart.destination});
        sentId="astra-handoff-"+id;
      }else{
        await issuePaymentSheet(tx,conversationId,sheetPrefix+sale.id,order,createdAt);
        sentId=sheetPrefix+sale.id;
        if(!await tx.chatMessage.findUnique({where:{id:sentId}})){
          sentId=outgoingId;
          await sendText(tx,conversationId,sentId,"Pedido "+order.number+" registrado. Espera a que una asesora confirme los datos de pago antes de pagar.",createdAt);
          await tx.conversation.update({where:{id:conversationId},data:{botEnabled:false,status:"REQUIERE_ASESOR",lastMessageAt:createdAt}});
        }
      }
    }else if(answer.kind==="carton"){
      await webHandoff(tx,conversationId,id,true);
      sentId="astra-handoff-"+id;
    }else{
      if(!answer.text || answer.text.length>1800)return false;
      const photos=specReply || quantityAnswer ? [] : gallery.length && answer===recommendation ? gallery : policy.matchPhoto && policy.images ?await salesPhotos(answer,raw,cart,tx):[];
      if (!await lockWebPhotoStock(tx, photos, answer === recommendation ? requested?.check : undefined)) return false;
      const proposal = answer.kind === "summary" ? storedWebOrder(answer.cart) : undefined;
      const scope = answer === recommendation && galleryFilter && !correctedCatalog?.text ? { galleryFilter } : {};
      const photoOnly = photos.length && !proposal
        ? answer.text === "Fotos del catálogo" || galleryIntro(raw, answer.text, photos.map(photo => photo.code), answer.cart.quantity)
        : undefined;
      // Retain only the item and count for a later quote, never an order number or consent.
      const quoted=proposal?.items.length===1 && proposal.items[0].mode==="unit" ? proposal.items[0] : undefined;
      const commercial= quoted ? startCommercial([quoted.code]) :
        !proposal && !answer.cart.box && !answer.cart.technicalChoice && !answer.cart.detailChoice &&
        !answer.cart.cameraChoice && !answer.cart.compare && ["select","ask"].includes(answer.kind)
        ? startCommercial(answer.cart.choices??[]) : undefined;
      if(commercial){
        if(answer.cart.destination)commercial.destination=answer.cart.destination;
        if(answer.cart.budgetCents)commercial.budget=answer.cart.budgetCents;
        else if(ceiling(raw))commercial.budget=Math.round(ceiling(raw)!*100);
        if(quoted)commercial.quantity=quoted.quantity;
        else if(answer.cart.pendingUnits)commercial.quantity=answer.cart.pendingUnits;
      }
      await sendText(tx,conversationId,outgoingId,answer.text,createdAt,proposal,photoOnly,scope.galleryFilter,commercial);
      await sendPhotos(tx,conversationId,outgoingId,createdAt,photos,scope.galleryFilter);
      if(answer.kind!=="stop")answer.cart.shown=[...new Set([...(cart.shown??[]),...photos.map(p=>p.url)])].slice(-10);
      if(answer.kind==="technical")await queueAdvisor(tx,{...chat,id,kind:"technical"});
      else await tx.conversation.update({where:{id:conversationId},data:{status:"ESPERANDO_CLIENTE",lastMessageAt:createdAt,unreadCount:0}});
    }
    await tx.astraCheckout.create({data:{...chat,id,messageId,kind:reminder?"reminder":answer.kind,payload:JSON.parse(JSON.stringify(answer.cart)),
      outgoingId:sentId,createdAt,status:"accepted"}});
    saved=answer;
    return true;
  },{timeout:10000});
  let handled=await perform(false);
  if(!handled&&productQuestion){
    productAnswer=await webProductQuestion(productQuestion.code,productQuestion.text,productQuestion.images)
      .catch(()=>"Ahora no pude comprobar ese dato. Si lo intentas de nuevo en un momento, lo reviso contigo.");
    handled=await perform(true);
  }else if(!handled&&inquiry){
    plan=await webToolPlan(inquiry).catch(()=>undefined);
    handled=await perform(true);
  }
  if (handled) turnTrace({channel:"WEB",conversationId,messageId,receivedAt},"sale",started,
    saved ? "checkout" : "duplicate", saved ? "stored" : "skipped",saved);
  if(handled)notifyWebChat(conversationId);
  return handled;
}

async function sendPhotos(tx: Prisma.TransactionClient, conversationId: string, outgoingId: string,
  createdAt: Date, photos: ProductPhoto[], galleryFilter?: string) {
  for (const [index, photo] of photos.entries()) {
    const key = outgoingId + "-photo-" + index;
    await tx.chatMessage.create({data:{id:key,externalMessageId:key,conversationId,createdAt,
      messageType:"IMAGE",mediaUrl:photo.url,content:"",direction:"OUTBOUND",senderType:"BOT",status:"sent",
      metadata:{astra:true,productCode:photo.code,...(galleryFilter ? {galleryFilter} : {})}}});
  }
}

async function sendText(tx:Prisma.TransactionClient,conversationId:string,id:string,content:string,createdAt:Date,
  proposal?: ReturnType<typeof storedWebOrder>, photoOnly?: boolean, galleryFilter?: string, commercial?:Commercial){
  await tx.chatMessage.create({data:{conversationId,id,externalMessageId:id,content,createdAt,messageType:"TEXT",
    direction:"OUTBOUND",senderType:"BOT",status:"sent",metadata:{astra:true,...(commercial?{commercial}:{}),...(proposal ? {proposal} : {}),...(photoOnly !== undefined ? {photoOnly} : {}),...(galleryFilter ? {galleryFilter} : {})}}});
}
