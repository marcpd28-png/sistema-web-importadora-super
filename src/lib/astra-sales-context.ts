import { customerSpelling } from "./astra-spelling";
import { batchDigest, unanswered, validCustomer } from "./astra-conversation";
import { words, type Evidence } from "./astra-policy";
import type { Turn } from "./whatsapp-draft";
import { catalogInstructions,catalogPortalUrl } from "./web-assistant-shortcuts";
import { catalogRequest, catalogSpelling, productSpelling } from "./astra-catalog-search";

export const windowMs = 15 * 60_000;

// Recover a product reference as a fresh price inquiry only. Never infer
// order consent or carry amounts, phone numbers or links into the cart.
export function quoteSubject(raw:string) {
  if(raw.length>180 || protectedInquiry(raw) || /[<>$@:/]/.test(raw))return;
  const q=normalizeRequest(raw)
    .replace(/^(?:quisiera saber |queria saber |me (?:da|dice) |meda |tiene[n]? )?(?:cual (?:es|era) )?(?:el |los )?precios? (?:de |del )?(?:la |el |los )?/,"");
  if(/^(?:table|tablets?)$/.test(q))return "precio de tablet";
  if(/^(?:vengo de parte de tik ?tok )?(?:tienen? (?:aun )?)?(?:los? )?game sticks? en stock$/.test(q))return "precio de game stick";
  if(/^(?:en su |el |un )?scooter (?:electrico )?navee? kids$/.test(q))return "precio de scooter navee kids";
  if(/^(?:robot (?:mascota )?)?emo(?: con ia)?$/.test(q))return "precio de robot emo";
  if(/^(?:este |ese |el |tienen |hay |foto de |foto del )?(?:mini )?(?:robot (?:inteligente )?)?eilik(?: precio| hay stock)?$/.test(q))return "precio de robot eilik";
  if(/^(?:la )?consola r36 ultra(?: tiene[n]?)?(?: precio)?$/.test(q))return "precio de consola r36 ultra";
  if(/^(?:cuentan con |tienen |busco )?(?:scotter|scooter) electrico para ninos?$/.test(q))return "precio de scooter electrico para ninos";
  if(/^(?:el )?aire acondicionado(?: el producto)?$/.test(q))return "precio de aire acondicionado";
  if(/^(?:quiero )?(?:el producto |robot )?e[bv]o se(?: 1 producto| quiero solamente un producto)?$/.test(q))return "precio de ebo se";
}

export function splitStockQuery(messages:string[]){
  if(messages.length<2 || messages.length>3 || !/^(?:en stock|hay stock|tienen stock|disponible|disponibles)$/.test(words(messages[messages.length-1])))return;
  const intro=messages.length===3?words(messages[0]):"";
  if(intro && !/^(?:hola|buenas|buenos dias|buenas tardes|vengo de parte de tik ?tok)$/.test(intro))return;
  const product=messages[messages.length-2];
  if(protectedInquiry(product) || /[<>$@:/]/.test(product))return;
  const model=words(product).replace(/^(?:tienen?|hay) (?:aun )?(?:(?:el|la|los|las) )?/,"");
  if(/^game sticks?$/.test(model))return "precio de game stick";
  return quoteSubject(model);
}

export function modelClarification(raw:string) {
  if(raw.length>140 || protectedInquiry(raw) || /[<>$@:/]/.test(raw))return;
  const q=normalizeRequest(raw).replace(/^(?:el )?precio (?:de |del )?(?:los )?/,"");
  if(/^(?:el )?foco ventilador de 24 pulgadas de 40 ?w(?: de potencia)?(?: cuanto esta)?$/.test(q))
    return "Para cotizar el foco ventilador, ¿necesitas exactamente 24 pulgadas y 40 W o te sirve otra potencia?";
  if(/^ventilador o aire acondicionado$/.test(q))
    return "¿Para qué ambiente lo necesitas y qué presupuesto tienes? Así te muestro opciones de ventiladores o aire acondicionado.";
  if(/^(?:lentes|gafas|visor) de realidad virtual$/.test(q))
    return "Para cotizar los lentes de realidad virtual, ¿los necesitas para celular o buscas un visor independiente?";
  if(/^robot (?:asistente )?aspirador(?:a)?(?: (?:trajeados|trapeador|trapeadora))?(?: inteligente)?(?: 3 en 1)?$/.test(q))
    return "Buscas un robot aspirador. ¿Tienes la marca o una foto de la etiqueta? Así verifico el modelo y el precio.";
}

export function tradeOffer(raw:string) {
  return /\bsomos (?:una empresa de )?(?:exportadores|fabricantes|proveedores) de\b/.test(words(raw)) &&
    /\b(?:contamos con|ofrecemos|desde china|de china)\b/.test(words(raw));
}

// Only retain the product and units for the private draft. Dispatch
// still checks the original message for tax identifiers and payment data.
export function bulkHeadset(raw:string) {
  if(raw.length>320 || /[@<>$:\/]/.test(raw))return;
  const match=/^(?:(?:buenas tardes|buenos dias|hola) )?(?:lo saluda [a-z ]{3,65} de [a-z ]{2,45} )?(?:necesito|solicito|quisiera) una cotizacion (?:por|para|de) ([1-9]\d{0,2}) (?:auriculares|audifonos) p9(?: nuestro ruc es \d{11})?$/.exec(words(raw));
  if(match)return Number(match[1]);
}
export const modelQuestion = "¿Me compartes la marca o una foto más cercana? Así puedo ayudarte a ubicar el modelo.";
export const astraGreeting = "¡Hola! Soy Superbot de Importaciones Super. ¿Qué producto buscas?";
export const reelQuestion = "¿Me envías otra captura del video donde se vea de cerca el producto o su caja? Así puedo confirmar el modelo.";
export function inquiryTurns(turns: Turn[], history: number) {
  const batch: Turn[] = [];
  for (const t of turns.slice(0, history + 1)) {
    if (
      !validCustomer(t) ||
      t.messageType !== "TEXT" ||
      turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs
    )
      break;
    batch.unshift(t);
  }
  return batch;
}

export function inquiryDigest(turns: Turn[], history: number, evidence?: Evidence | null) {
  if (!turns.length) return "";
  if(evidence?.sequence)return batchDigest(turns.slice(0,34).map(t=>({...t,content:JSON.stringify([
    t.content,t.status,t.direction,t.senderType,t.astraReply,t.createdAt
  ])})));
  // Include the context that selected a model, not just the last incoming text.
  if (evidence?.resolution) {
    const alternatives = evidence.resolution.type === "alternatives";
    const context = turns.slice(0, evidence.resolution.visual || alternatives ? Math.min(13, history * 2 + 1) : history + 1);
    return batchDigest(
      context.map((t) => ({
        ...t,
        content: JSON.stringify([t.direction, t.senderType, t.status, !!t.astraReply, !!t.outgoingPhoto, t.content,
            ...(t.unverifiedAttachment ? ["attachment", t.attachmentRefs] : []),
          ...(alternatives || evidence.resolution?.contents ? [t.createdAt, t.shopping, t.webCodes] : []),
          ...(evidence.resolution?.contents ? [t.productContextCode] : [])]),
      })),
    );
  }
  return batchDigest([...unanswered(turns.slice(1), history, turns[0]), turns[0]]);
}

export function plainCustomer(t: Turn) {
  return t.content.startsWith("El cliente compartió ") || (t.media && t.content === "Foto de producto")
    ? ""
    : t.content;
}
export function normalizeRequest(text: string) {
  return catalogSpelling(productSpelling(words(customerSpelling(text))))
    .replace(/^vuenas\b/, "buenas")
    .replace(/^(?:jola+|hols|ola+) /, "hola ")
    .replace(/^bs (dias|tardes|noches)\b/, (_, part) => part === "dias" ? "buenos dias" : "buenas " + part)
    .replace(/\b(?:porfa(?:vor|bor)?|porfvaor|xfa|x favor)\b/g, "por favor")
    .replace(/\bbuena stardes\b/g, "buenas tardes")
    .replace(/\b(?:juehos|juegs)\b/g, "juegos")
    .replace(/\bx mayor\b/g, "por mayor")
    .replace(
      /^(?:(?:hola+|buen dia|buenos dias|buenas tardes|buenas noches|buenas(?! tardes\b| noches\b)|por favor) )+/,
      "",
    )
    .replace(/(?: (?:por favor|gracias))+$/, "");
}
export const isGreeting = (s: string) => /^(?:hola+|buen dia|buenos dias|buenas tardes|buenas noches|buenas)$/.test(s);
export function catalogKind(text: string) {
  const s = normalizeRequest(text);
  if (/^(?:(?:agradeceria|solicito|quisiera|deseo) )?(?:(?:el|tu|su) )?envio (?:de |del )(?:tu |su |el )?catalogo$/.test(s)) return "catalog";
  if (
    /^(?:que|cuales) (?:son los )?productos (?:ofrecen|tienen|hay|venden) (?:en |de )?(?:el |su |tu )?catalogo$/.test(s)
  )
    return "categories";
  if (catalogRequest(s)?.general) return "catalog";
}
export function catalogAnswer(kind: "catalog" | "categories",policy?:import("./astra-policy").Policy) {
  return (
    (kind === "categories"
      ? "En el catálogo puedes explorar cámaras, parlantes, videojuegos, juguetes y artículos para el hogar y la cocina.\n"
      : "") + (policy?.catalog==="portal" ? "Catálogo oficial\n"+catalogPortalUrl+"\n¿Qué modelo quieres cotizar?" : catalogInstructions)
  );
}
export const protectedInquiry = (raw: string) =>
  /\b(?:asesor(?:a|as|es)?|persona|humano|operador|reclamo|pague|pagado|pagar|pago|pedido|voucher|comprobante|transferencia|deposito|tarjeta|devolucion|reembolso|cancelar|denuncia|estafa|dni|ruc|ya compre|ya pague|yapee|yapie|plinee|plinie|plin|garantia|factura|boleta|fallo|falla)\b/.test(
    words(raw),
  ) || /\d{8,}|@[\w.-]+|https?:\/\//i.test(raw);
