import { customerSpelling } from "./astra-spelling";
import { batchDigest, unanswered, validCustomer } from "./astra-conversation";
import { words, type Evidence } from "./astra-policy";
import type { Turn } from "./whatsapp-draft";
import { catalogInstructions,catalogPortalUrl } from "./web-assistant-shortcuts";
import { catalogRequest, catalogSpelling, productSpelling } from "./astra-catalog-search";

export const windowMs = 15 * 60_000;
// Only for recovering shopping preferences and quantities on a new customer turn.
// Delivery, order confirmation and grouping of incoming messages keep their own clocks.
export const commercialWindowMs = 4 * 24 * 60 * 60_000;

// Only these clarification prompts leave a product inquiry pending.
export const productQuestions = {
  quote: "¿Qué producto y cuántas unidades necesitas? Así puedo revisar el precio que te corresponde.",
  formal: "¿Busca un producto, desea cotizar o necesita ayuda con el envío?",
  natural: "¿Buscas un producto, quieres cotizar o necesitas ayuda con el envío?",
};
export const codeOrPhotoQuestion = (quantity: number) =>
  "Para cotizar " + quantity + (quantity === 1 ? " unidad" : " unidades") +
  ", ¿me confirmas el código exacto o me compartes una foto?";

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
  if(/^(?:el |busco |tienen )?ventilador doble(?: no lo veo en el catalogo)?$/.test(q))
    return "¿Buscas el ventilador de dos cabezales o el de doble aspa? Si tienes una captura, puedo comparar el modelo.";
  if(/^(?:lentes|gafas|visor)(?: de)? (?:vr|realidad virtual)$/.test(q))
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
          ...(evidence.resolution?.contents ? [t.productContextCode] : []),
          ...(t.commercial ? [t.commercial,t.createdAt] : []),
          ...(t.quantityFor ? [t.quantityFor.id,t.quantityFor.code,t.createdAt] : [])]),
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
    .replace(/\b(tablets?) gigante{2,}s?\b/g, "$1 gigante")
    .replace(/\b(?:wathsap|whatsap|wasap|watsap)\b/g,"whatsapp")
    .replace(/^vuenas\b/, "buenas")
    .replace(/^(?:jola+|hols|ola+)(?= |$)/, "hola")
    .replace(/^bnas\b/,"buenas")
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

// Strip conversational scaffolding before matching technical descriptions.
// "indica" on its own occurs in unrelated specification sheets.
export function priceRequest(text: string) {
  const q = normalizeRequest(text).replace(/^(?:y )?(?:(?:me )?(?:puede[ns]?|podria[ns]?|podrias) )?(?:me )?(?:indica[sn]?|indicar(?:me)?|dice[ns]?|decir(?:me)?|pasa[sn]?|pasar(?:me)?|brinda[sn]?|brindar(?:me)?|confirma[sn]?|confirmar(?:me)?|comparte[ns]?|compartir(?:me)?|indiqueme|indicame|digame|dime|pasame|dame|quisiera saber|queria saber|quiero saber) (?=(?:(?:el|los|su|sus) )?(?:precios?|cuanto)\b)/,"");
  if (/^(?:(?:quiero|deseo|ver|sus|su|los|el|y|dame) )*(?:precios?|cuanto (?:esta|vale|cuesta|sale|estan|cuestan))(?: (?:de|del|de la) (?:este|ese|esta|esa|producto|modelo))?$/.test(q)) return "precio";
  return q;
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

// A use case is not a list of products to sell. Never infer electrical
// compatibility from a device name, or quote an accessory in its place.
export function powerUse(raw:string){
  if(raw.length>180 || protectedInquiry(raw) || /[<>$@:]/.test(raw))return;
  const q=normalizeRequest(raw);
  if(!/^(?:(?:quiero|necesito|busco|lo quiero|es) para |(?:si |se )?(?:puede|sirve para|puedo) cargar )(?:(?:una?|mi|el|la) )?(?:parlante|laptop|computadora|televisor|celular)(?: para (?:la )?playa)?(?: y (?:una? |mi |el |la )?(?:parlante|laptop|computadora|televisor|celular))?$/.test(q))return;
  if(!q.includes("cargar") && !q.includes(" y "))return;
  return q.includes("cargar") ?
    "Para verificar si puede cargar tus equipos, ¿cuántos watts (W) indica cada cargador? Puedes enviarme una foto de las etiquetas." :
    "¿Buscas una estación de energía para alimentar ambos equipos? ¿Qué potencia en watts (W) indica cada cargador?";
}

// Keep only a recent, contiguous offer made by Superbot in this thread.
// Prices, stock, links and customer text are never carried into the answer.
export function recentOfferContext(turns:Turn[], history:number, batchSize:number, question:string):
  {codes:string[];goal:"stock"|"price"|"details"|"photo";quantity?:number}|undefined{
  if(!history || !batchSize || !turns.length || protectedInquiry(question))return;
  const q=normalizeRequest(question).replace(/^(?:y |quisiera |quiero |me das |me puedes dar )/,"")
    .replace(/^(por|para) (dos|tres|cuatro|cinco)(?= |$)/,(_,prefix,n)=>prefix+" "+(["dos","tres","cuatro","cinco"].indexOf(n)+2));
  const goal=/^(?:mas )?(?:informacion|info|detalles|caracteristicas|especificaciones)(?: del producto| de ese modelo)?$/.test(q)?"details":
    /^(?:el )?(?:cuanto (?:esta|cuesta|vale)|precios?|costo|a cuanto)(?: de ese| tiene| del producto)?$/.test(q)?"price":
    /^(?:hay|tienen|tiene|queda|aun hay|esta|sigue|sigue estando)(?: en)? (?:stock|disponible|disponibilidad)$/.test(q)?"stock":
    /^(?:(?:me )?(?:envias|mandas|muestras|pasas) )?(?:una |la |las )?(?:fotos?|imagen|imagenes)(?: del producto)?$/.test(q)?"photo":undefined;
  const qty=/^(?:y )?(?:por |para |cuanto (?:por|seria por|sale por) )([1-9]\d?)(?: unidades| unds| piezas)?$/.exec(q);
  const option=/^(?:el |la |opcion |la opcion )([1-5]|primer[ao]|segund[ao]|tercer[ao])(?: precio| cuanto cuesta)?$/.exec(q);
  if(!goal && !qty && !option)return;
  const codes:string[]=[];
  let expected=0,bridge=false,albumTime:number|undefined;
  for(const t of turns.slice(batchSize,history+1)){
    const age=+turns[0].createdAt- +t.createdAt;
    if(age<0 || age>windowMs || t.status==="failed" || t.status==="deleted" || t.media || t.unverifiedAttachment)break;
    const s=normalizeRequest(t.content);
    if(t.direction==="INBOUND"){
      if(bridge && !codes.length && validCustomer(t) && !t.productContextCode && !option && !protectedInquiry(t.content)){
        const exact=/^(?:precio (?:de |del )?|codigo |modelo )?([a-z]{1,5}\d{2,6}(?:-[a-z0-9]+)?)$/i.exec(t.content.trim());
        if(exact){codes.push(exact[1].toUpperCase());break;}
      }
      if(codes.length || !bridge || !validCustomer(t) || t.productContextCode ||
          !/^(?:gracias|ok|hola|precio|mas informacion|informacion|hay stock|(?:hacen?|realizan) envios|(?:y )?el envio|horarios?)$/.test(s))break;
      bridge=false;
      continue;
    }
    if(!t.astraReply)break;
    if(albumTime!==undefined && (!t.outgoingPhoto || albumTime- +t.createdAt>30000 || +t.createdAt>albumTime))break;
    if(t.outgoingPhoto && !t.content.includes("S/"))continue;
    if(!codes.length && /^(?:con gusto te ayudo me cuentas|con gusto te ayudo con los precios|sobre que producto|si hacemos envios|una asesora cotiza|atendemos de|gracias por escribirnos|soy superbot|a que distrito|te hacemos envios|buscas un producto quieres cotizar)/.test(s)){
      bridge=true;
      continue;
    }
    if(protectedInquiry(t.content) || /\b(?:agotado|no disponible|alternativa|reemplazo|descuento|cajon|reserva|pagar|subtotal)\b/.test(s))break;
    const lines=t.content.replace(/\)\s*\n(?=S\/)/g,") ").split("\n").filter(l=>/S\/\s*\d/.test(l) && /\([A-Z0-9_-]{2,30}\)/i.test(l));
    if(!lines.length)break;
    const found:string[]=[];
    for(const line of lines){
      const ids=[...line.matchAll(/\(([a-z0-9_-]{2,30})\)\s*(?:·|a |[-–] )?\s*S\//gi)];
      if(ids.length!==1)return;
      found.push(ids[0][1]);
    }
    const pos=/^\s*([1-5])\.\s/.exec(lines[0]);
    if(albumTime!==undefined && pos)break;
    if(expected && (!pos || Number(pos[1])!==expected))return;
    codes.unshift(...found);
    // A gallery sent as consecutive captions is one offer. The last
    // attachment alone is not evidence that the buyer chose that item.
    if(!pos && t.outgoingPhoto && lines.length===1){
      albumTime??=+t.createdAt;
      continue;
    }
    if(!pos || Number(pos[1])===1){expected=0;break;}
    expected=Number(pos[1])-1;
  }
  if(!codes.length || codes.length>5 || new Set(codes).size!==codes.length || expected)return;
  const index=option?({primero:1,primera:1,segundo:2,segunda:2,tercero:3,tercera:3} as Record<string,number>)[option[1]]??Number(option[1]):0;
  if(index && (!codes[index-1] || codes.length<2))return;
  return {codes:index?[codes[index-1]]:codes,goal:goal??"price",quantity:qty?Number(qty[1]):undefined};
}
