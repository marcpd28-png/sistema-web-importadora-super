import { publishedFields, productSources } from "./astra-fact-sheet";
import { photoIntent } from "./astra-photo-request";
import {readProductLabel,corroboratedName,photoQuestion,validPhotoSku} from "./astra-local-photo";
import { salesGuard } from "./astra-eligibility";
import { approvedLesson } from "./astra-lesson-store";
import { learningEnabled } from "./astra-learning";
import { hasOwnViews } from "./product-ad-references";
import { observePhoto } from "./astra-visual-inquiry";
import { compareApprovedViews } from "./astra-product-views";
import {quoteMatch} from "./astra-product-quote";
import {matchesSheet,reviewedSheet,sheetFor} from "./astra-reviewed-sheets";
import { prepareBundle } from "./astra-bundle";
import { catalogTitle, resolveCatalog } from "./astra-catalog-retrieval";
import { catalogPhotoUrls } from "./telegram-product-image";
import { companionAnswer } from "./astra-catalog-context";
import { photoSubjectHint } from "./astra-photo-context";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { prisma } from "./prisma";
import { words, type AstraChannel, type Evidence, type Policy } from "./astra-policy";
import { protectedTurn, prepareDraft, type Context, type Services } from "./astra-decision";
import { cleanImage, downloadIncoming, transcribe } from "./astra-media-files";
import { ASSISTANT_PRODUCT_SELECT, mapAssistantProduct } from "./shop-assistant";
import { matchSimulatorProductImage } from "./super-bot-simulator-image-match";
import { liveSuperBotModel } from "./super-bot-model";
import { imageFollowUp, hasQuestion } from "./astra-question";
import { answerForProduct, comparisonDraft, identifiedProduct } from "./astra-product-quote";
export { quoteMatch } from "./astra-product-quote";
import type { Turn } from "./whatsapp-draft";
import {alternativeCodes,alternativeText,categoryHint,operationalPhoto,protectedPhoto,questions,reaction,simplePhoto,supportThread} from "./astra-photo-guide";
import {compareSheets,sheetIndex,uniqueSheet} from "./astra-sheet-match";

export type TurnMedia = { kind: "image" | "audio" | "multiple"; id: string; images?: string[] };
type MediaTurn = Turn & { media: TurnMedia };
export type MediaContext = Context & { conversationId: string; messageId: string; source: Pick<MediaTurn, "id" | "media">; caption: string; priorQuestion?: string };

export function selectMedia(latest: Turn, previous: Turn[], policy: Policy, channel: AstraChannel): MediaTurn | undefined {
  if (!policy.enabled) return;
  let turn = latest;
  if (!turn.media) {
    if (!policy.history) return;
    const target = words(latest.content);
    const detail = /^(?:(?:quiero|precio de|me interesa) )?(?:(?:el|la) )?(?:(?:de la|de|del|color|de color) )?(?:izquierda|derecha|medio|centro|arriba|abajo|primer[oa]|segund[oa]|tercer[oa]|roj[oa]|azul|verde|amarill[oa]|naranja|negr[oa]|blanc[oa]|rosa(?:d[oa])?|morado|gris|dorado|plateado)(?: por favor| porfa)?$/.test(target);
    if (!detail && !(previous[0]?.media?.kind === "image" && (imageFollowUp(target) || photoSubjectHint(target))) && !/^(?:y |el |su |tiene |tienen )?(?:precio|precios|costo|cuanto cuesta|cuanto esta|cuanto vale|cuanto sale|cuanto|stock|hay stock|disponible|disponibilidad|lo tienen|tienen|este|esta|info|informacion)(?: por favor| porfa)?$/.test(words(latest.content))) return;
    turn = previous[0];
    // Only bridge our own explicit disambiguation question, never unrelated turns.
    if (detail && policy.history >= 2 && turn?.direction === "OUTBOUND" &&
        /^que producto de la imagen (te|le) interesa /.test(words(turn.content))) turn = previous[1];
    if (detail && turn?.media?.kind !== "image") return;
    if (!turn || latest.createdAt.getTime() - turn.createdAt.getTime() > 180_000) return;
  }
  if (!turn.media || turn.senderType !== "CUSTOMER" || turn.direction !== "INBOUND" ||
    ["deleted", "failed"].includes(turn.status ?? "") || (turn.media.kind === "audio" && !policy.voice) ||
    (turn.media.kind === "image" && !policy.images)) return;
  if (channel==="WEB" && (turn.media.id!==turn.id || !webAttachment(turn.media))) return;
  return { ...turn, media: turn.media };
}

const webAttachment=(media:TurnMedia)=>media.kind==="audio" ? /^shop:voice-[a-f0-9]{64}:0$/.test(media.id) :
  media.kind==="image" && /^shop:photo-[a-f0-9]{64}:0$/.test(media.id);
const digitWords: Record<string, string> = {
  cero: "0", uno: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9",
};
const letterWords: Record<string, string> = {
  be: "B", ce: "C", de: "D", efe: "F", ge: "G", hache: "H", jota: "J", ka: "K", ele: "L",
  eme: "M", ene: "N", pe: "P", erre: "R", ese: "S", te: "T", uve: "V", equis: "X", zeta: "Z",
};

export function normalizeDictation(text: string) {
  return text.replace(/\b(ene|eme|ele|equis|erre|uve|ese|efe|hache|jota|ka|ge|zeta|be|ce|de|pe|te|[a-z])[\s-]+((?:(?:cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|\d+)\b[\s,-]*){1,7})/gi,
    (raw: string, letter: string, sequence: string, index: number) => {
      const prefix = words(text.slice(0, index));
      if (/^(de|te|a|y|o|e|u)$/i.test(letter) && !/\b(codigo|referencia|modelo)$/.test(prefix)) return raw;
      const digits = words(sequence).split(" ").map(d => digitWords[d] ?? d).join("");
      if (digits.length < 2 || digits.length > 6) return raw;
      return (letterWords[letter.toLowerCase()] ?? letter.toUpperCase()) + digits + " ";
    }).trim();
}

export async function currentProduct(code: string, id?: string): Promise<ReturnType<typeof mapAssistantProduct> | null> {
  const item = await prisma.product.findFirst({
    where: { ...salesGuard, code: { equals: code, mode: "insensitive" }, ...(id ? { id } : {}), isVisible: true, unitPrice: { gt: 0 } },
    select: { ...ASSISTANT_PRODUCT_SELECT, ...publishedFields, media: { ...ASSISTANT_PRODUCT_SELECT.media, take: undefined, where: { type: "IMAGE" } } },
  });
  if (!item) return null;
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 }, select: { currencySymbol: true } });
  return { ...mapAssistantProduct(catalogTitle(item), settings?.currencySymbol || "S/"), ...productSources(item), artwork: reviewedArtwork(item), catalogPhotos: catalogPhotoUrls(item.code, item) };
}

export const mediaServices = {
  download: downloadIncoming, transcribe, lookup: currentProduct,
  identify: async (bytes: Buffer, context: Pick<Context, "message" | "recentMessages">) =>
    matchSimulatorProductImage(await cleanImage(bytes), { model: liveSuperBotModel(), enabled: true, context }),
};

// Only use the authenticated incoming attachment. Never learn a price or stock
// level from the printed artwork, even if the entire sheet matches.
export async function localPhotoDraft(channel:AstraChannel, conversationId:string, turns:Turn[],policy:Policy,single=false){
  const latest=turns[0];
  if(!policy.enabled || !policy.images || latest?.media?.kind!=="image" || !simplePhoto(latest))return;
  if(supportThread(turns))return {status:422 as const,error:"Foto vinculada a una consulta de posventa. Revisar el caso."};
  const bytes=await downloadIncoming({channel,conversationId,source:{id:latest.id,media:latest.media}}).catch(()=>null);
  if(!bytes)return;
  if(reaction(bytes))return {status:409 as const,error:"Reacción sin consulta de producto."};
  const reviewed=reviewedSheet(bytes);
  const evidence:Evidence={medium:"image",history:0,products:[],writer:"Catálogo local",reason:"Categoría de la imagen por confirmar"};
  const attachmentId=latest.media.id;
  if(reviewed){
    const code=alternativeCodes[reviewed];
    const item=code?await currentProduct(code):null;
    if(item && sheetFor(reviewed)?.note==="exact" && matchesSheet(reviewed,item)){
      return quoteMatch(item,{...evidence,reason:"Ficha revisada y modelo verificado",mediaQuote:{code,attachmentId}},policy);
    }
    const photoGuide={topic:reviewed,attachmentId};
    const text=item && policy.interpretNames && policy.training?.behavior?.alternatives!=="ask" && alternativeText(reviewed,item);
    if(item && text){
      const draft=quoteMatch(item,{...evidence,reason:"Alternativa revisada del catálogo",photoGuide},policy);
      return {...draft,text,evidence:{...draft.evidence,recognized:false}};
    }
    return {status:200 as const,text:questions[reviewed],evidence:{...evidence,photoGuide}};
  }
  const lesson=await approvedLesson(channel,bytes,policy);
  if (lesson) {
    const {lessonReply}=await import("./astra-sales-resolution");
    return (await lessonReply(lesson,"",policy,attachmentId)) ??
      {status:422 as const,error:"La ficha aprobada cambió. Revisar el producto antes de responder."};
  }
  const [label,ranked]=await Promise.all([
    readProductLabel(bytes).catch(()=>null),
    sheetIndex().then(rows=>compareSheets(bytes,rows)).catch(()=>[]),
  ]);
  const candidate=uniqueSheet(ranked);
  if(label && operationalPhoto(label.text))
    return {status:422 as const,error:"Adjunto operativo. Verificar antes de cotizar."};
  if(!label || protectedPhoto(label.text,!!candidate))return;
  if(candidate){
    const code=candidate.code;
    if(label.code && label.code!==code)return {status:422 as const,error:"El código y la imagen indican modelos distintos."};
    const exact=label.code===code || (!/\b(?:cod|codigo)\b/.test(words(label.text)) && /^[A-Z]{1,3}\d{3,6}$/.test(code) &&
      label.text.toUpperCase().split(/[^A-Z0-9_/-]+/).includes(code));
    if(!validPhotoSku(code) || !exact)return;
    const item=await currentProduct(code,candidate.id);
    if(!item || item.artwork?.conflict || !(item.unitPriceValue>1) || item.stockUnits<1 ||
      !corroboratedName(item.name,label.text))return;
    return quoteMatch(item,{...evidence,reason:"Ficha, nombre y código verificados con la foto del catálogo",mediaQuote:{code,attachmentId}},policy);
  }
  const topic=categoryHint(label.text);
  if(single && !topic && !label.code && policy.multipleViews && learningEnabled(policy,true) && await hasOwnViews()){
    const observation=await observePhoto(channel,conversationId,latest,attachmentId,bytes);
    const result=await compareApprovedViews(observation,policy,attachmentId);
    if(result)return result;
  }
  if(!topic || label.code)return;
  const item=await currentProduct(alternativeCodes[topic]);
  const text=item && alternativeText(topic,item);
  if(item && text && policy.interpretNames && policy.training?.behavior?.alternatives!=="ask"){
    const draft=quoteMatch(item,{...evidence,reason:"Alternativa del catálogo, modelo de la foto sin confirmar",photoGuide:{topic,attachmentId}},policy);
    return {...draft,text,evidence:{...draft.evidence,recognized:false}};
  }
  return {status:200 as const,text:questions[topic],evidence:{...evidence,photoGuide:{topic,attachmentId}}};
}

export async function prepareMediaDraft(input: MediaContext, policy: Policy, deps: Services, media = mediaServices) {
  const { channel, recentMessages, source } = input;
  const kind = source.media.kind;
  const voice = kind === "audio";
  const formal = policy.tone === "formal";
  const evidence: Evidence = {
    medium: kind === "multiple" ? undefined : kind,
    writer: voice ? "Nota de voz · Catálogo" : liveSuperBotModel() + " · Catálogo",
    history: recentMessages.length, products: [], reason: voice ? "Producto identificado en el audio" : "Producto identificado en la foto",
  };
  const ask = (reason: string, text?: string) => ({
    status: 200 as const, text: text || (formal ? "¿Podría indicarme el código o modelo del producto para verificar su precio y stock?"
      : "¿Me indicas el código o modelo del producto para confirmar el precio y el stock?"),
    evidence: { ...evidence, writer: "Solicitud de aclaración", reason },
  });
  if ((channel==="WEB" && (source.media.id!==source.id || !webAttachment(source.media))) || !policy.enabled || (voice ? !policy.voice : !policy.images)) {
    return { status: 422 as const, error: "El análisis está en pausa." };
  }
  if (kind === "multiple") return ask("Varios adjuntos en un mensaje", "¿Qué producto de los archivos te interesa consultar primero?");
  const caption = input.caption.startsWith("El cliente compartió ") || input.caption === "Foto de producto" ? "" : input.caption;
  const accompanying = source.id === input.messageId ? caption : [caption, input.message].filter(t => !t.startsWith("El cliente compartió ")).join(" ");
  const sensitive = (s: string) => /\b(pague|pagado|comprobante|voucher|transferi|reembolso|devolucion|ya deposite|yapee|reclamo|cancelar|ya pagamos|ya hice el pago|ya hice la transferencia|ya te yapee|plinee|plinie|ya abone)\b/.test(words(s));
  // Do not analyse receipts. Other verifiable questions in the same text
  // can still be handled through the normal channel policy.
  async function operation(text: string) {
    const result = await prepareBundle({...input,message:text},policy,deps,
      async (query,code) => deps.findFacts({message:query, productContextCode:code, recentMessages:[],maxProductCards:2}),evidence);
    return result ?? ask("Revisión personal de la operación", "Gracias por avisarnos. Permíteme revisar los detalles antes de confirmar.");
  }
  if (sensitive(accompanying) || input.pending?.some(sensitive) || (input.priorQuestion && sensitive(input.priorQuestion))) return operation(accompanying);
  const hint = !voice && policy.history && policy.interpretNames && (input.pending?.length ?? 0)<=1
    ? photoSubjectHint(accompanying || input.priorQuestion) : undefined;
  let bytes: Buffer;
  try {
    bytes = await media.download(input);
  } catch {
    return ask("Adjunto no disponible o de más de 12 MB", hint || "¿Puedes reenviarlo o escribirme el nombre y modelo del producto?");
  }
  if (!voice) {
    const pendingQuestions = input.pending?.filter(imageFollowUp) ?? [];
    const question = accompanying || pendingQuestions.at(-1) || (input.priorQuestion && (hint || imageFollowUp(input.priorQuestion)) ? input.priorQuestion : "");
    let match;
    try {
      match = await media.identify(bytes, { message: question || "Identificar el producto de la foto", recentMessages });
    } catch {
      return ask("Foto no legible",hint);
    }
    if (match.status !== "matched" || !match.product || (match.confidence ?? 0) < 0.9) {
      if (match.reason === "multiple_objects") return ask("Varios productos en la captura", formal
        ? "¿Qué producto de la imagen le interesa? Puede indicarme el color o la posición, o enviarme un recorte."
        : "¿Qué producto de la imagen te interesa? Puedes indicarme el color o la posición, o enviarme un recorte.");
      if (media===mediaServices && (match.status==="unavailable" || match.status==="unmatched")) {
        const label=await readProductLabel(bytes).catch(()=>undefined);
        if(label?.code){
          const item=await media.lookup(label.code);
          if(item && item.code===label.code && item.unitPriceValue>1 && item.stockUnits>0 &&
             !item.artwork?.conflict && corroboratedName(item.name,label.text)) {
            const verified={...evidence,writer:"Lectura local de la ficha",reason:"Código impreso y nombre verificados en catálogo"};
            if(source.id===input.messageId && !input.pending?.length &&
                (!question || /^(?:precio|cuanto cuesta|cuanto esta|precio por favor|tienen stock|tienen este)$/.test(words(question))))
              return quoteMatch(item,{...verified,mediaQuote:{code:item.code,attachmentId:source.media.id}},policy);
            if (!question || !/\d/.test(question))
              return answerForProduct(item,verified,policy,{message:question,recentMessages},deps);
          }
        }
        const clarification=label && photoQuestion(label.text);
        if(clarification) return ask("Categoría visible en la captura, modelo por verificar",clarification);
      }
      if (hint) return ask("Producto indicado por el cliente, modelo de la foto sin verificar",hint);
      if (match.status === "unavailable") return ask("Análisis visual no disponible","¿Me envías una foto más cercana donde se lea el modelo o me dices qué producto buscas?");
      return ask("Foto sin coincidencia única", formal
        ? "¿Podría enviar una foto más cercana del producto o una captura donde se vea el modelo?"
        : "¿Me envías una foto más cercana del producto o una captura donde se vea el modelo?");
    }
    if (match.source === "reference") evidence.reason = "Foto comparada con el catálogo y referencias revisadas";
    if (match.source === "code") evidence.reason = "Código de la imagen verificado en el catálogo";
    if (match.capture) evidence.reason += match.capture === "video" ? " · Captura de video" : " · Captura de " + match.capture;
    if (match.sceneOrigin) evidence.reason += " · Escena similar de " + match.sceneOrigin;
    const fresh = await media.lookup(match.product.code, match.product.id);
    if (fresh && question) {
      const combined = await prepareBundle({ ...input, message: question, productContextCode: fresh.code }, policy, deps,
        async (_, code) => !code || code === fresh.code
          ? { text: fresh.name, contextProductCode: fresh.code, products: [fresh] }
          : { text: "Modelo por verificar" }, evidence);
      if (combined) return combined;
    }
    return fresh ? answerForProduct(fresh, evidence, policy, { message: question, recentMessages }, deps) : ask("Producto sin ficha pública o precio confirmado");
  }
  let transcript: string;
  try {
    transcript = normalizeDictation(await media.transcribe(bytes));
  } catch {
    return ask("No se pudo transcribir el audio completo", "¿Podrías escribirme tu consulta o enviarme una nota de voz más breve?");
  }
  const message = [transcript, accompanying].filter(Boolean).join(" ").slice(0, 600);
  if (sensitive(transcript)) return operation(message);
  const spoken=/^(?:hola |buenos dias |buenas tardes |buenas noches )?(?:precio|cuanto cuesta|cuanto esta|cuanto vale|tienen stock)(?: de| del)?(?: el)? (?:codigo |modelo )?([a-z]{1,3}\d{3,6})(?: por favor)?$/.exec(words(transcript));
  if(spoken && source.id===input.messageId && !input.pending?.length && !accompanying){
    const card=await media.lookup(spoken[1].toUpperCase());
    if(card && card.code===spoken[1].toUpperCase() && card.stockUnits>0 && card.unitPriceValue>1)
      return quoteMatch(card,{...evidence,photoIntent:photoIntent(message),mediaQuote:{code:card.code,attachmentId:source.media.id}},policy);
  }
  if (source.id === input.messageId) evidence.photoIntent = photoIntent(message);
  const combined = await prepareBundle({ ...input, message },policy,deps,async (query,code) => {
    if (!code) return deps.findFacts({message:query,recentMessages,maxProductCards:2});
    const card = await media.lookup(code);
    return card ? { text:card.name, products:[card],contextProductCode:card.code } : { text:"Modelo por verificar" };
  },evidence);
  if (combined) return combined;
  const codes = [...new Set((message.toUpperCase().match(/\b[A-Z]{1,4}[-_]?\d{2,6}[A-Z]?\b/g) ?? []))];
  if (codes.length > 1) return ask("Varios modelos mencionados en el audio");
  if (codes.length === 1 && !protectedTurn(words(message))) {
    const exact = await media.lookup(codes[0]);
    if (exact) return answerForProduct(exact, evidence, policy, { message, recentMessages }, deps);
  }
  const companions = !protectedTurn(words(message)) && await companionAnswer(message, policy);
  if (companions) {
    const options = comparisonDraft(companions.facts, message, { ...evidence, reason: "Audio · " + companions.reason }, policy);
    if (options) return options;
    const cards = companions.facts.products ?? [];
    if (companions.facts.contextProductCode && cards.length === 1) {
      const fresh = await media.lookup(cards[0].code, cards[0].id);
      return fresh ? answerForProduct(fresh, evidence, policy, { message, recentMessages }, deps) : ask("Sin precio o disponibilidad verificados");
    }
    return { status: 200 as const, text: companions.facts.text, evidence: {
      ...evidence, reason: "Audio · " + companions.reason, products: cards.map(c =>
        ({ name: c.name, code: c.code, price: c.unitPrice, stock: c.stockUnits, photo: null })),
    } };
  }
  // Do not mistake the first result or a related alternative for a positive identification.
  const facts = await deps.findFacts({ message, recentMessages, maxProductCards: 5,
    allProductPhotos: policy.allProductPhotos && policy.matchPhoto && !protectedTurn(words(message)) });
  if (facts.meta?.requiresAdvisor) return { status: 422 as const, error: "Revisión personal necesaria." };
  const options = (!codes.length || facts.catalogGallery) && !protectedTurn(words(message)) &&
    comparisonDraft(facts, message, { ...evidence, reason: "Audio · Modelos del catálogo" }, policy);
  if (options) return options;
  const exactQuestion = hasQuestion(message) && ["product-detail", "exact-model"].includes(facts.meta?.intent || "");
  const only = !protectedTurn(words(message)) && identifiedProduct(facts, exactQuestion ? "" : message);
  if (only &&
    (!codes.length || words(only.name + " " + only.code).split(" ").includes(words(codes[0])))) {
    const fresh = await media.lookup(only.code, only.id);
    if (fresh) return answerForProduct(fresh, { ...evidence, ...(facts.shopping ? { shopping: facts.shopping } : {}) }, policy, { message, recentMessages }, deps);
  }
  const interpreted = !protectedTurn(words(message)) && await resolveCatalog(message, facts, policy, recentMessages);
  if (interpreted) {
    const options = comparisonDraft(interpreted.facts, message, { ...evidence, reason: "Audio · " + interpreted.reason }, policy);
    if (options) return options;
    const cards = interpreted.facts.products ?? [];
    if (identifiedProduct(interpreted.facts, interpreted.facts.contextProductCode && hasQuestion(message) ? "" : message)) {
      return answerForProduct(cards[0], { ...evidence, reason: "Audio · " + interpreted.reason }, policy, { message, recentMessages }, deps);
    }
    return { status: 200 as const, text: interpreted.facts.text, evidence: {
      ...evidence, reason: "Audio · " + interpreted.reason,
      products: cards.map((c, i) => ({ name: c.name, code: c.code, price: c.unitPrice, stock: c.stockUnits,
        photo: i < policy.photos && c.telegramImageUrl?.startsWith("/api/telegram/product-image/") ? c.telegramImageUrl : null })),
    } };
  }
  if (facts.products?.length || codes.length || facts.searchClarification?.length ||
      /clarification|unavailable/.test(facts.meta?.intent || "")) return ask("Audio sin un modelo único confirmado");
  // A question about opening hours or deliveries still uses the channel's normal rules.
  const result = await prepareDraft({ channel, message, recentMessages }, { ...deps, findFacts: async () => facts }, policy);
  if (result.status !== 200) return result;
  return { ...result, evidence: { ...result.evidence, medium: "audio" as const, ...(evidence.photoIntent ? { photoIntent: evidence.photoIntent } : {}), reason: "Audio · " + result.evidence.reason } };
}
