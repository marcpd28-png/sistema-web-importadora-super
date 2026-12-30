import { selected as hasOption } from "./astra-options";
import { customerSpelling } from "./astra-spelling";
import { continueInquiry } from "./astra-continuity";
import { companionAnswer, companionPriceSubject } from "./astra-catalog-context";
import { prepareBundle } from "./astra-bundle";
import { resolveCatalog } from "./astra-catalog-retrieval";
import { hasQuestion } from "./astra-question";
import { answerForProduct, comparisonDraft, identifiedProduct, previousOption, quoteMatch } from "./astra-product-quote";
import { words, type Evidence, type Policy, type AstraChannel } from "./astra-policy";
import { confirmedCorrectionCode, messengerDecision } from "./bot-corrections/service";
import { PET_QUESTION } from "./bot-corrections/messenger-pet";
import { getCatalogRequestScope } from "./catalog-intent";
import type { ShopAssistantReply } from "./shop-assistant-types";
import { catalogAnswer } from "./astra-sales-context";
import { reviewFacts } from "./super-bot";
import { composeLiveSuperBotReply, type SuperBotLiveRecentMessage } from "./super-bot-live-ai";
import { liveSuperBotModel } from "./super-bot-model";

export type Context = {
  channel: AstraChannel;
  regenerate?: boolean;
  message: string;
  pending?: string[];
  publications?: string[];
  recentMessages: SuperBotLiveRecentMessage[];
  productContextCode?: string;
  contextCategorySlug?: string;
};
type Decision = { facts: ShopAssistantReply; reason: string; fixed?: boolean; selected?: boolean };
export type Services = { findFacts: typeof reviewFacts; compose: typeof composeLiveSuperBotReply; guidance?: import("./astra-guidance").GuidanceSources };
export const protectedTurn = (text: string) => text.startsWith("el cliente compartio ") ||
  /\b(pague|pago|pagos|pedido|pedidos|comprobante|voucher|transferi|deposito|devolucion|reembolso|reclamo|anulacion|cancelar|cancelacion|estafa)\b/.test(text);

import {matchRule,verifiedRule} from "./astra-training";
function template(text: string, reason: string): Decision {
  return { facts: { text }, reason, fixed: true };
}

const reasons: Record<string, string> = {
  welcome: "Saludo", thanks: "Agradecimiento", acknowledgment: "Cierre de conversación",
  payment: "Comprobante o devolución pendiente de revisión", attachment: "Adjunto sin analizar",
  hours: "Horario de atención de la tienda", shipping: "Política de envíos", location: "Dirección de tienda",
  "human-assistance": "Solicitud de atención personal", "product-detail": "Ficha de producto",
  "product-unavailable": "Consulta de disponibilidad", "stock-limit": "Límite de existencias",
  "exact-model": "Modelo identificado", product_clarification: "Confirmación de producto",
  product_type_clarification: "Aclaración de uso o tipo", "multi-product-quote": "Cotización de varios productos",
  clarification: "Faltan datos para identificar el producto",
};

export async function decide(context: Context, config: Policy, find: Services["findFacts"] = reviewFacts): Promise<Decision> {
  const { message, recentMessages, channel, productContextCode, contextCategorySlug } = context;
  const normalized = words(message);
  // Check for a second candidate even if the owner limits the preview to one.
  const input = { message, recentMessages, productContextCode, contextCategorySlug, maxProductCards: Math.max(2, config.products) };
  if (!protectedTurn(normalized)) {
    const match = matchRule(config,message);
    const automatic=verifiedRule(config,message);
    if(automatic && match)return template(automatic,"Pregunta automática · "+match.phrase);
    if (match) return template(match.reply, "Regla propia · " + match.phrase);
    const choice = config.history ? previousOption(message, recentMessages.slice(-config.history)) : undefined;
    if (choice !== undefined) {
      if (!choice) return template(config.tone === "formal" ? "¿Qué código de la lista prefiere?" : "¿Qué código de la lista prefieres?", "Elección por aclarar");
      const facts = await find({ message: choice, productContextCode: choice, maxProductCards: 1 });
      const item = facts.products?.find(p => p.code === choice && p.id && p.stockUnits > 0 && p.unitPriceValue > 0);
      if (!item || facts.meta?.requiresAdvisor || facts.meta?.intent === "product-unavailable") {
        return template("Permíteme confirmar la disponibilidad de ese modelo.", "Modelo elegido sin disponibilidad confirmada");
      }
      return { facts: { text: item.name, products: [item] }, selected: true, reason: "Modelo elegido · " + choice };
    }
    if (channel === "MESSENGER" && config.corrections) {
      // No conversation id or file bytes. The matcher only sees the same bounded text as Astra.
      const correction = await messengerDecision({ ...input, hasAttachments: false },config);
      if (correction && correction !== "strip") {
        const reason = "Corrección aprobada de Messenger";
        if (typeof correction === "object") {
          const result = template(correction.text, reason);
          if ("photoCode" in correction && typeof correction.photoCode === "string" && correction.photoCode) {
            const code = correction.photoCode;
            const lookup = await find({ message: code, productContextCode: code, maxProductCards: 1 });
            result.facts.products = lookup.products?.filter(p => p.code === code);
          }
          return result;
        }
        return template(correction === "acknowledge" ? (hasOption(config,"reaction")?"¡Gracias! Aquí estoy si tienes otra consulta.":"¡Gracias!") : correction === "remind"
          ? "Para revisar el precio, ¿buscas el robot de compañía o el dispensador de alimento?" : PET_QUESTION, reason);
      }
      const code = await confirmedCorrectionCode("messenger", message, recentMessages.at(-1));
      if (code) return { facts: await find({ ...input, message: code, productContextCode: code }),
        reason: "Confirmación de una corrección aprobada · " + code };
    }
    const scope = getCatalogRequestScope(message);
    if (scope !== null && !/\b(no|sin)\b.*\bcat[a-z]*\b/.test(normalized)) {
      if (config.catalog === "advisor") return template("Permíteme revisar qué catálogo corresponde a tu consulta.", "Catálogo a cargo del asesor");
      if (!scope || /^(de|general|virtual|completo|por favor|gracias|porfa|de productos)$/.test(scope)) {
        return template(catalogAnswer("catalog",config), "Catálogo y pedido por el chat");
      }
    }
    const subject = config.history>=2 && !productContextCode && !contextCategorySlug && !context.pending?.length
      ? companionPriceSubject(message,recentMessages.slice(-config.history)) : undefined;
    const companion = await companionAnswer(subject ?? message, config);
    if (companion) return companion;
  }
  const facts = await find({ ...input, allProductPhotos: config.allProductPhotos && config.matchPhoto && !protectedTurn(normalized) });
  if (facts.catalogGallery) return { facts, reason: facts.products?.length ? "Fotos del catálogo · Modelos y variantes verificados" : "Modelo sin disponibilidad", fixed: true };
  if (!protectedTurn(normalized)) {
    const suggestion = await resolveCatalog(message, facts, config, recentMessages);
    if (suggestion) return suggestion;
  }
  const intent = facts.meta?.intent || "";
  const custom = intent === "welcome" ? config.greeting : intent === "shipping" ? config.shipping :
    intent === "location" ? config.location : "";
  if (custom && !protectedTurn(normalized)) return template(custom, reasons[intent] + " · texto propio");
  return { facts, reason: reasons[intent] || (facts.products?.length ? "Búsqueda en el catálogo" : "Consulta de tienda y contexto") };
}

function backup(facts: ShopAssistantReply, p: Policy) {
  const formal = p.tone === "formal";
  const items = (facts.products ?? []).filter(item => item.stockUnits > 0 && item.unitPriceValue > 0 &&
    !/https?:|www\./i.test(item.name + item.code + item.unitPrice));
  if (items.length && facts.meta?.intent !== "product-unavailable" && !facts.searchClarification?.length) {
    const choices = items.map(item => item.name.slice(0, 44) + " (" + item.code + ") · " + item.unitPrice);
    const question = formal ? "¿Le interesa alguna de estas opciones?" : "¿Te interesa alguna de estas opciones?";
    while (choices.length && choices.join("\n").length + question.length + 1 > 280) choices.pop();
    if (choices.length) return choices.join("\n") + "\n" + question;
  }
  if (["welcome", "thanks", "acknowledgment", "payment", "attachment", "hours", "shipping", "location", "human-assistance"].includes(facts.meta?.intent ?? "")) {
    const text = facts.text.split("Ubicación:")[0].trim();
    if (text && text.length <= 280 && !/https?:|www\./i.test(text)) return text;
  }
  if(hasOption(p,"backup"))return "¿Me compartes el nombre, modelo o una foto del producto que buscas?";
  return formal ? "Con gusto le ayudo. ¿Podría indicarme qué producto busca?"
    : "¡Con gusto te ayudo! ¿Qué producto estás buscando?";
}

// A packaging colour or an advertised price cannot identify a catalog variant.
// Ask for the missing identifier instead of inferring a SKU from a department.
function referenceQuestion(context: Context, config: Policy, message: string) {
  if (context.productContextCode || protectedTurn(message) ||
      /\b(?:horario|envios?|direccion|ubicacion|asesor|garantia|reclamo|(?:sku|codigo|modelo) [a-z]{1,6} \d{2,6}[a-z]?|[a-z]{1,6}\d{2,6}[a-z]?)\b/.test(message) ||
      config.rules.some(r=>(" "+message+" ").includes(" "+words(r.phrase)+" "))) return;
  const formal = config.tone === "formal";
  if (/\b(?:caja|empaque|envoltura) (?:de color |color )?(?:verde|azul|roj[ao]|negr[ao]|blanc[ao]|amarill[ao]|morad[ao]|rosad[oa])\b/.test(message) &&
      /\b(?:precio|cuanto|costo)\b/.test(message)) {
    return "Para verificar el precio necesito identificar el modelo. " +
      (formal ? "¿Puede enviarme una foto de la etiqueta o el código de la caja?" : "¿Me envías una foto de la etiqueta o el código de la caja?");
  }
  const size = /\b([1-9]\d{0,2}) pulgadas\b/.exec(message);
  if (size && /\b(?:anuncio|anunciaron|promocion|promovieron|publicaron|publicidad|ofertaron|publicacion)\b/.test(message)) {
    return "Para comprobar el precio y la disponibilidad del modelo de " + size[1] + " pulgadas de la promoción, " +
      (formal ? "¿puede compartir una captura del anuncio o el código del producto?" : "¿me compartes una captura del anuncio o el código del producto?");
  }
}

export async function prepareDraft(context: Context, deps: Services, config: Policy, allowBackup = true) {
  if (!hasOption(config,"literal") && !protectedTurn(words(context.message)) && !config.rules.some(r=>(" "+words(context.message)+" ").includes(" "+words(r.phrase)+" "))) {
    context = {...context, message:customerSpelling(context.message),
      pending:context.pending?.map(m=>protectedTurn(words(m)) ? m : customerSpelling(m))};
  }
  context = continueInquiry(context, config);
  const comment = words(context.message);
  if (!context.pending?.length && !/[?¿]/.test(context.message) &&
    /^(?:muy )?(?:buen[oa]s?|excelentes?|geniales?) (?:buenos |buenas )?(?:productos?|precios?|atencion|servicio)(?: (?:y |el |los |la )?(?:precio[s]?|productos?|atencion|servicio)(?: tambien)?)?$/.test(comment)) {
    return {status:200 as const,text:"¡Gracias por tu comentario!",evidence:{products:[],reason:"Comentario positivo",history:context.recentMessages.length,writer:"Respuesta de cortesía"} satisfies Evidence};
  }
  const bundle = await prepareBundle(context,config,deps,async (query,code) => {
    if (code) return deps.findFacts({ message:code, productContextCode:code, maxProductCards:2 });
    const {recentMessages,pending}=context;
    const earlier = pending?.length ? recentMessages.slice(0,-pending.length) : recentMessages;
    const result = await decide({...context,message:query,recentMessages:earlier},config,deps.findFacts);
    return result.facts;
  });
  if (bundle) return bundle;
  const reference = referenceQuestion(context, config, comment);
  if (reference) return { status: 200 as const, text: reference, evidence: {
    products: [], reason: "Referencia por verificar", history: context.recentMessages.length, writer: "Aclaración de producto",
  } satisfies Evidence };
  // Filter each requested display size separately. A cheaper different size
  // or an item outside the budget must not be presented as a match.
  const sizes = /\b(?:tv|televisor(?:es)?|monitor(?:es)?) (?:de )?(\d{2,3}) o (\d{2,3}) pulgadas\b/.exec(words(context.message));
  const budget = /\b(\d{1,6}) soles\b/.exec(words(context.message));
  if (sizes && budget && config.allProductPhotos && config.matchPhoto && !protectedTurn(words(context.message))) {
    const kind = sizes[0].split(" ")[0];
    const options = await Promise.all(sizes.slice(1).map(size=>deps.findFacts({message:kind+" "+size+" pulgadas", allProductPhotos:true,maxProductCards:config.products})));
    const cards = options.flatMap((facts,i)=>facts.catalogGallery && !facts.meta?.requiresAdvisor
      ? facts.products?.filter(p=>p.stockUnits>0 && p.unitPriceValue>0 && p.unitPriceValue<=Number(budget[1]) &&
        new RegExp("\\b"+sizes[i+1]+"(?:\\b|inch)").test(words(p.name)))??[] : []);
    const evidence: Evidence = {reason:"Medidas y presupuesto",history:context.recentMessages.length,writer:"Ficha del catálogo",products:[],shopping:{query:kind,max:Number(budget[1])}};
    if(!cards.length) return {status:200 as const, text:"No pude confirmar un modelo de esas pulgadas dentro de tu presupuesto. ¿Prefieres revisar otros tamaños o ajustar el presupuesto?",evidence};
    if(cards.length===1) return quoteMatch(cards[0],evidence,config);
    return comparisonDraft({text:"Opciones",products:cards,shopping:evidence.shopping},kind,evidence,config) ?? {status:422 as const,error:"Verifica las medidas y el presupuesto."};
  }
  const { facts, reason, fixed, selected } = await decide(context, config, deps.findFacts);
  if (facts.meta?.requiresAdvisor || !facts.text.trim()) {
    return { error: "Esta consulta requiere una respuesta personal.", status: 422 } as const;
  }
  const evidenceBase: Evidence = { ...(facts.shopping ? { shopping: facts.shopping } : {}), reason, history: context.recentMessages.length, writer: "Ficha del catálogo", products: [] };
  if (selected) return quoteMatch(facts.products![0], { ...evidenceBase, selected }, config);
  const protectedMessage = protectedTurn(words(context.message));
  const options = !protectedMessage && comparisonDraft(facts, context.message, evidenceBase, config);
  if (options) return options;
  const exactQuestion = hasQuestion(context.message) && ["product-detail", "exact-model"].includes(facts.meta?.intent || "");
  const product = !protectedMessage && identifiedProduct(facts, facts.catalogGallery || exactQuestion ? "" : context.message);
  if (product && (facts.catalogGallery || exactQuestion || !context.recentMessages.some(m => m.role === "assistant" &&
      (" " + words(m.text) + " ").includes(" " + words(product.code) + " ")))) {
    return answerForProduct(product, evidenceBase, config, context, deps);
  }
  const products = facts.products?.slice(0, config.products);
  const verifiedReply = { ...facts, products };
  if (!fixed && products && products.length > 1 && !facts.meta?.intent) {
    // The old visual channel referred to a carousel that is absent from private drafts.
    verifiedReply.text = "Hay varias coincidencias en el catálogo. Menciona opciones por su nombre o código y precio, sin prometer fotos ni archivos.";
  }
  const courtesy = !context.regenerate && !products?.length && ["thanks","acknowledgment"].includes(facts.meta?.intent??"") &&
    /^(?:ok|okey|gracias|muchas gracias|gracias por la informacion|entendido|perfecto gracias)$/.test(words(context.message)) &&
    !context.pending?.length && verifiedReply.text.length<=280 && !/https?:|www\./i.test(verifiedReply.text);
  const locked = fixed || courtesy || ["stock-limit","multi-product-quote","payment","shipping","location","hours","human-assistance"].includes(facts.meta?.intent ?? "");
  const draft = locked ? verifiedReply : await deps.compose({
    message: context.message, recentMessages: context.recentMessages, verifiedReply,
    textOnlyDraft: true, draftChannel: context.channel, style: { tone: config.tone, emoji: config.emoji, regenerate: context.regenerate },
  });
  const fallback = !locked && draft === verifiedReply;
  if (fallback && !allowBackup) {
    return { error: "Astra no pudo preparar un borrador verificado. Intenta de nuevo.", status: 503 } as const;
  }
  const photos = new Set<string>();
  const evidence: Evidence = {
    ...(facts.shopping ? { shopping: facts.shopping } : {}), reason, history: context.recentMessages.length, writer: reason.startsWith("Astra ·") || reason.includes("por Astra") ? liveSuperBotModel() + " · Catálogo" : fixed ? "Texto fijo" : fallback ? "Respaldo de la tienda" : liveSuperBotModel(),
    products: (products ?? []).map(p => {
      const url = p.telegramImageUrl;
      const photo = url && url.startsWith("/api/telegram/product-image/") && p.stockUnits > 0 && p.unitPriceValue > 0 &&
        !photos.has(url) && photos.size < config.photos ? url : null;
      if (photo) photos.add(photo);
      return { id: p.id, name: p.name, code: p.code, price: p.unitPrice, stock: p.stockUnits, photo };
    }),
  };
  if (locked && !fixed) evidence.writer = "Datos verificados de la tienda";
  return { status: 200, evidence, text: fallback ? backup(verifiedReply, config) :
    locked && !fixed ? draft.text.split("Ubicación:")[0].trim() : draft.text } as const;
}
