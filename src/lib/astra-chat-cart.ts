import { selected as hasOption } from "./astra-options";
import { companionShopping, companionModel } from "./astra-catalog-context";
import { chatOrderPattern } from "./chat-order-code";
import { productSpecs, photoQuestion, specificFeature, followUpField } from "./astra-product-specs";
import { photoIntent, photoSubject } from "./astra-photo-request";
import { verifiedContents, contentsInquiry, contentsEvidence } from "./astra-contents";
import { ASSISTANT_PRODUCT_SELECT, mapAssistantProduct, isAdultAssistantProduct } from "./shop-assistant";
import { productSources, publishedFields } from "./astra-fact-sheet";
import { salesGuard, mentionsInactive, reviewNotice, reviewPrices } from "./astra-eligibility";
import {
  followQuantity,
  readyToBuy,
  objection,
  fixedPriceRequest,
  effective,
  hesitation,
  addOnQuestion,
  budgetOption,
  spendingLimit,
  withinBudget,
  memoryOption,
} from "./astra-sales-followup";
import { deliveryDestination } from "./astra-brief-offer";
import { cartonRequest, cartonPrompt, destinationPrompt, shippingQuestion, shippingTerms, wholesalePrompt, wholesaleQuestion, provinceInquiry, provincePrompt, wholesaleCatalog, locationQuestion, hoursQuestion, pricePrompt } from "./astra-commerce";
import { catalogRequest, searchLink } from "./astra-catalog-search";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import type { Prisma } from "@prisma/client";
import { buildSellableProductWhere } from "./store-shared";
import { normalizeRequest, catalogAnswer, priceRequest } from "./astra-sales-context";
import { getPublicProductName } from "./product-name";
import { webDeliveryCents, webMoney, orderUnitPrice, storedWebOrder, type WebOrder } from "./web-order";
import { matchesProductQuery, productQueryTerms } from "./catalog-query";
import { identities } from "./astra-catalog-retrieval";
import {purchaseDetails} from "./astra-brief-offer";
import { quoteSubject, modelClarification, powerUse } from "./astra-sales-context";
import {asksShipping,shippingAnswer} from "./astra-commerce";
import { matchesCatalogProductFamily } from "./catalog-product-family";
import { colorReply, contextualModel, fanPosition, quoteFragment, quoteIdentity, variedOptions } from "./astra-quote-context";
import { verifyOrder, WebOrderConflict } from "./web-order-service";
import { sellingPoint } from "./astra-selling-points";

export type DirectChannel = "WHATSAPP" | "MESSENGER";
import type {Policy} from "./astra-policy";
import {priority,closingQuestion,behavior} from "./astra-training";
export type Cart = {
  unavailableRobot?: string;
  sizeInquiry?: boolean;
  proposedQty?: number;
  technicalChoice?: "power"|"connector"|"wattage"|"headset"|"battery";
  batteryValue?:number;
  batteryUnit?:"W"|"Wh"|"mAh"|"Ah";
  batteryForm?:"station"|"loose";
  headsetPort?: "usb c"|"lightning";
  phoneBrand?: string;
  phoneModelKnown?: boolean;
  streamingAppKnown?: boolean;
  cameraChoice?: boolean;
  detailChoice?: boolean;
  detailQuestion?: string;
  search?: string;
  asking?: boolean;
  shown?: string[];
  noPhotos?: boolean;
  extra?: string;
  compare?: boolean;
  choices?: string[];
  budgetCents?: number;
  pendingUnits?: number;
  quantity?: number;
  box?: boolean;
  webOrder?: WebOrder;
  deliverySet?: boolean;
  destination?: string;
  delivery?: "delivery" | "pickup";
};
export type Answer = {
  kind: "technical" | "carton" | "select" | "summary" | "pay" | "ask" | "notice" | "stop";
  text: string;
  optionNote?: string;
  cart: Cart;
};
const money = (n: number) => webMoney(n, "S/");
const filter = () => ({ AND: [buildSellableProductWhere(), salesGuard] });
const words = (s: string) =>
  normalizeRequest(s)
    .replace(/[^a-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/);
const unit = (s: string) =>
  s.length > 4 ? s.replace(/(or|on|al|il|ar|ol|an|el)es$/, "$1").replace(/s$/, "") : s;
const safeName = (s: string) =>
  getPublicProductName(s)
    .replace(/[\r\n]/g, " ")
    .slice(0, 70);
const result = (kind: Answer["kind"], text: string, cart: Cart = {}): Answer => ({
  kind,
  text,
  cart: kind === "ask" ? { ...cart, asking: true } : cart,
});

export function orderConfirmation(raw: string) {
  return new RegExp("^(?:s[ií][, ]+)?confirmo(?: (?:mi |el )?(?:pedido|compra))?(?: ("+chatOrderPattern+"))?[.!]?$","i").exec(
    raw.trim(),
  );
}

function priceText(unitCents: number, wholesaleCents?: number, min = 3) {
  return (
    money(unitCents) +
    " por unidad. " +
    (wholesaleCents
      ? "Desde " + min + " unidades, " + money(wholesaleCents) + " c/u."
      : "Sin otra tarifa mayorista publicada.")
  );
}

function availablePrice(p:{unitPrice:unknown;wholesalePrice:unknown;wholesaleMinQty:number;stockUnits:number}) {
  const unit=Math.round(Number(p.unitPrice)*100);
  if (p.stockUnits<p.wholesaleMinQty)
    return money(unit)+" por unidad. "+(p.stockUnits===1?"Queda 1 unidad.":"Quedan "+p.stockUnits+" unidades.");
  return priceText(unit,Math.round(Number(p.wholesalePrice)*100),p.wholesaleMinQty);
}

function optionText(rows: {name:string;code:string;unitPrice:unknown;wholesalePrice:unknown;wholesaleMinQty:number;stockUnits:number;technicalSpecs?:string|null}[],policy?:Policy) {
  const points=behavior(policy).detail?rows.map(sellingPoint):[];
  return "¿Cuál prefieres?\n"+rows.map((p,i)=>
    (i+1)+". "+safeName(p.name)+" ("+p.code+") · "+
      availablePrice(p)+
      (points[i]?" "+points[i]+".":"")
  ).join("\n")+"\nResponde con el número de opción.";
}

export function cartSummary(order: WebOrder, deliverySet: boolean) {
  const saving = order.items.reduce(
    (n, i) => n + (i.wholesale && i.unitCents ? Math.max(0, i.unitCents - i.priceCents) * i.quantity : 0),
    0,
  );
  const single = order.items.length === 1 && order.items[0];
  return [
    "Pedido " + order.number,
    ...order.items.map(
      (i) =>
        safeName(i.name) +
        " (" +
        i.code +
        ") · " +
        i.quantity +
        " × " +
        money(i.priceCents) +
        (i.wholesale ? " mayorista" : "") +
        " = " +
        money(i.lineCents),
    ),
    ...(saving
      ? ["Ahorras " + money(saving) + " frente al precio por unidad."]
      : single && single.unitCents
        ? [priceText(single.unitCents, single.wholesaleCents, single.wholesaleMin)]
        : []),
    !deliverySet
      ? "Subtotal " + money(order.subtotalCents) + ". ¿Recojo en tienda o envío?"
      : order.shippingPending
        ? "Productos " +
          money(order.subtotalCents) +
          ". " +
          (order.note ? order.note + ". " : "") +
          shippingTerms +
          "\nEscribe «Confirmo mi pedido» para solicitar la cotización."
        : "Recojo gratis · Total " +
          money(order.totalCents) +
          ".\n¿Está bien? Escribe «Confirmo mi pedido» para recibir el QR y las cuentas.",
  ].join("\n");
}

// These short category names are valid opening messages without a verb or SKU.
export function cartCategory(query: string) {
  return !!companionShopping(query) || /^(?:(?:focos? )?ventilador(?:es)?(?: (?:de )?(?:pared|techo|mesa|piso|pedestal|pie))?(?: opalux)?(?: \d{1,4} ?w)?|tablets?|parlantes?(?: jbl)?|aires? acondicionados?|camaras?|audifonos?|proyector(?:es)?(?: gamer)?(?: con (?:mandos|controles))?)$/.test(query);
}

// Ignore numbers in model names and power ratings when extracting quantities.
export async function planCart(
  tx: Prisma.TransactionClient,
  channel: DirectChannel | "WEB",
  raw: string,
  number: string,
  last: Cart = {},
  offerCodes: string[] = [],
  policy?: Policy,
): Promise<Answer | undefined> {
  // A customer can paste back one catalog line. Discard the quoted amount
  // and look up the current price; never interpret it as a quantity.
  if (raw.length > 240) return;
  if(!last.webOrder && !last.box && policy?.interpretNames!==false){
    const use=powerUse(raw);
    if(use)return policy?.training?.behavior?.clarification!=="review"?result("ask",use,last):undefined;
    const ask=modelClarification(raw);
    if(ask && policy?.training?.behavior?.clarification!=="review")
      return result("ask",ask,{});
    const subject=quoteSubject(raw);
    if(subject)raw=subject;
  }
  const pasted = /^([^\n@<>$]{3,100}) \(([A-Z0-9_-]{2,36})\) a S\/ \d{1,5}\.\d{2} por unidad\.?$/i.exec(raw.trim());
  if (pasted && !last.webOrder) {
    const item = await tx.product.findUnique({where:{code:pasted[2].toUpperCase()},select:{name:true,code:true}});
    if (!item || normalizeRequest(safeName(item.name)) !== normalizeRequest(pasted[1])) return;
    raw = "precio de "+item.code;
  }
  const fixed = fixedPriceRequest(raw);
  const limit=fixed ? undefined : spendingLimit(raw);
  if (!fixed && !limit && /[@$<>:/]|www\.|[0-9][.,][0-9]/.test(raw)) return;
  const prev = storedWebOrder(last);
  const choices = last.choices?.length ? last.choices : offerCodes;
  const remembered = prev ? last : { ...last, ...(choices.length ? { choices } : {}) };
  const original = normalizeRequest(raw);
  if(!prev && !last.box && asksShipping(original))
    return result("notice",shippingAnswer(policy),remembered);
  if (!prev && choices.length>1 && /^(?:quiero |prefiero |me interesa )?(?:ese|esa|el otro|la otra|el anterior|la anterior)$/.test(original))
    return result("ask","¿Cuál de estos modelos? "+choices.map((code,i)=>(i+1)+". "+code).join(" · ")+". Dime el número de opción.",remembered);
  const handling=policy?.training?.objection;
  const controls=behavior(policy);
  const opted=(key:import("./astra-options").OptionKey)=>hasOption(policy,key);
  const cartonReply=cartonPrompt(policy);
  const volumeReply=wholesalePrompt(policy);
  if (!prev && !last.box && policy?.interpretNames!==false && controls.clarification!=="review") {
    const pool=/^(?:(?:que precio tiene|precio de|tienen|busco) )?(?:la |una )?piscina (?:de )?([1-9]\d{2})(?: ?cm)?$/.exec(original);
    const size=/^la de ([1-9]\d{2})(?: ?cm)?$/.exec(original);
    const plane=/^(?:precio de |tienen |[1-9] )?(?:aviones|avion) (?:de )?(?:maniobras|mabiobras)(?: anti ?choque)?$/.test(original);
    const mini=/^(?:precio de |tienen )?mini aire acondicionado$/.test(original);
    const knownPool=size && choices.length===1 && await tx.product.findFirst({
      where:{code:choices[0], name:{contains:"piscina",mode:"insensitive"}},select:{id:true}});
    const cm=pool?.[1] ?? (knownPool ? size?.[1] : undefined);
    if (cm || plane || mini) {
      const term=cm?"piscina":plane?"avion":"aire acondicionado";
      const candidates=await tx.product.findMany({
        where:{...filter(),name:{contains:term,mode:"insensitive"},stockUnits:{gt:0},unitPrice:{gt:1}},
        select:ASSISTANT_PRODUCT_SELECT,orderBy:{code:"asc"},take:50,
      });
      const valid=candidates.filter(p=>!isAdultAssistantProduct(p) && /^[A-Z0-9_-]{2,36}$/i.test(p.code) &&
        !/[@<>\n]|https?:|s\s*\//i.test(p.name) &&
        (cm ? /^(?:sq )?piscina (?:inflable )?(?:medida )?\d{3}\b/i.test(safeName(p.name)) :
          plane ? /^(?:juguete )?avion drone\b/i.test(safeName(p.name)) : /^aire acondicionado\b/i.test(safeName(p.name))));
      const fits=(name:string)=>cm ? new RegExp("\\b"+cm+"\\s*(?:cm\\b|[x*×])","i").test(name) :
        plane ? /\bmaniobras\b/i.test(name) && /\banti ?choque\b/i.test(name) : /\bmini\b/i.test(name);
      const exact=valid.find(p=>fits(p.name));
      let lead=cm?"No tengo confirmada la piscina de "+cm+" cm.":plane?
        "No tengo confirmadas las maniobras ni la protección antichoque.":"No tengo confirmada la versión mini.";
      if(cm && !exact){
        const history=await tx.product.findMany({where:{...salesGuard,name:{contains:"piscina",mode:"insensitive"}},
          select:{name:true,stockUnits:true}});
        const matching=history.filter(p=>/^piscina\b/i.test(safeName(p.name))&&fits(p.name));
        if(matching.length && matching.every(p=>p.stockUnits<=0))lead="La piscina de "+cm+" cm está agotada por el momento. 😔";
      }
      const item=exact ?? valid[0];
      if(!item || (!exact && (controls.alternatives==="ask" || opted("stock"))))
        return result("ask",lead+" ¿Te muestro otras opciones?",{});
      const price=priceText(Math.round(Number(item.unitPrice)*100),item.stockUnits>=item.wholesaleMinQty && item.wholesaleMinQty>=3?
        Math.round(Number(item.wholesalePrice)*100):undefined,item.wholesaleMinQty);
      return result("ask",(exact?"":lead+"\nComo alternativa tengo ")+safeName(item.name)+" ("+item.code+")\n"+price+
        (exact?" ¿Cuántas unidades deseas?":cm?" ¿Te sirve esta medida?":" ¿Te interesa este modelo?"),{choices:[item.code]});
    }
  }
  if (fixed) {
    const current = prev?.items.length===1 ? prev.items[0] : undefined;
    const code = prev ? current?.code : choices.length===1 ? choices[0] : undefined;
    const policy = opted("fixed") ? "Respetamos los precios publicados, sin descuentos adicionales. " : "Trabajamos con precios fijos. ";
    if (last.box || current?.mode==="box") return result("carton",cartonReply,remembered);
    if (!code || last.detailChoice || last.technicalChoice)
      return result("ask",policy+"¿Qué modelo quieres cotizar? Dime el código o el nombre.",remembered);
    const qty = fixed.qty ?? current?.quantity ?? last.proposedQty ?? last.quantity ?? 1;
    const item = await tx.product.findFirst({where:{...filter(),code,stockUnits:{gt:0},unitPrice:{gt:1}},select:{...ASSISTANT_PRODUCT_SELECT,...publishedFields}});
    if (!item || isAdultAssistantProduct(item) || qty>item.stockUnits || qty<1 || (item.wholesaleMinQty<3 && item.wholesalePrice && qty>=item.wholesaleMinQty))
      return result("ask",policy+"No puedo confirmar disponibilidad para esa cantidad. ¿Qué cantidad o modelo alternativo te serviría?",{choices:[code]});
    const price = effective(item,qty);
    const min = item.wholesaleMinQty;
    const tier = min>=3 && min<=item.stockUnits && effective(item,min)<effective(item,1);
    const note = tier && qty<min ? " Desde "+min+" unidades del mismo modelo, "+money(effective(item,min))+" c/u." :
      tier && qty>=min ? " Ya incluye el precio mayorista." : "";
    const fact = controls.detail && sellingPoint(item);
    const text = policy+code+" · "+qty+" × "+money(price)+" = "+money(price*qty)+"."+note+(fact?"\n"+fact+".":"");
    if (prev) return result("ask",text+"\nTu pedido sigue igual. Para revisar el resumen, escribe «lo quiero».",last);
    if(handling && handling!=="auto" && /^(?:(?:pero|y|es|esta|muy|me parece|bien|un poco|demasiado) )*(?:car[oa]s?|carisim[oa]s?|kar[oa])$/.test(original)){
      const answer=await budgetOption(tx,code,qty,handling);
      if(answer){
        const next={quantity:qty,delivery:last.delivery,deliverySet:last.deliverySet,destination:last.destination};
        return answer.code?result("select",policy+answer.text,{...next,choices:[code,answer.code],compare:true}):
          result("ask",policy+answer.text,{...next,choices:[code]});
      }
    }
    return result("ask",text+"\n¿Te preparo "+(qty===1?"una unidad":qty+" unidades")+" de "+code+"?",{
      choices:[code],quantity:qty,proposedQty:qty,delivery:last.delivery,deliverySet:last.deliverySet,destination:last.destination
    });
  }
  if(last.sizeInquiry && !prev && /^(?:(?:necesito|quiero|uno|de|para|minimo|un|ambiente|sala) )*(?:\d{2,4}|\d{1,3} ?(?:x|por) ?\d{1,3}|\d{1,3} ?(?:cm|metros|centimetros|m2|m|pulgadas))(?: ?(?:cm|metros|centimetros|m2|m|pulgadas|cuadrados))?$/.test(original))
    return result("ask","No tengo medidas ni cobertura confirmadas para esa consulta. ¿Quieres que una asesora lo verifique?",remembered);
  // An article before a physical requirement isn't an order quantity, even
  // when the number also appears in the name of a catalog item.
  if (!prev && /^(?:(?:si|quiero|busco|necesito|deseo|de|con|una?|la|que tenga) )*(?:salida|potencia|capacidad)(?: de salida| continua| de pico)? (?:de )?\d{1,5}(?: ?(?:wh|w|watts?|vatios?|kw|mah|ah|v|voltios?))?(?: por favor)?$/.test(original))
    return result("ask","¿Para qué equipo necesitas esa especificación? Dime el tipo de producto y la unidad de medida para revisar la ficha.",{asking:true});
  if (/^(?:audio|video|sticker|nota de voz|documento|imagen)$/.test(original)) return;
  if (/^(?:si claro|claro que si|esta|ese|esa|este|esas|esos|asi es|cuanto estas)$/.test(original))
    return choices.length>1 ? result("ask","¿Cuál de los modelos te interesa? Dime el número de opción o el código.",remembered) : undefined;
  if (/^(?:entiendo |ok |listo )?(?:muchas )?gracias(?: por la informacion)?[.! ]*$/i.test(raw.trim()))
    return result("notice","¡De nada! Si deseas retomar la compra, dime el modelo.",remembered);
  if (/^(?:me puede[s]? |puede[s]? )?(?:ensenar|mostrar|mandar|enviar)(?:me)? (?:la |una )?foto del producto(?: tal vez me este confundiendo)?$/.test(original) &&
      (prev?.items.length===1 || choices.length===1)) raw="manda la foto";
  const intentPhoto = photoIntent(raw);
  if (intentPhoto !== "normal") {
    const subject = photoSubject(raw);
    if (intentPhoto === "avoid" && !subject) return;
    if (intentPhoto==="request" && choices.length>1 && !prev &&
      /^(?:(?:me )?(?:puedes?|podrias?) )?(?:mostrar|enviar|mandar|mandame|enviame|muestrame|quiero ver)? ?(?:las )?(?:fotos|imagenes)(?: de (?:cada uno|los modelos|esos modelos|todos|las opciones))?$/.test(original)){
      const rows=await tx.product.findMany({where:{AND:[filter(),{code:{in:choices},stockUnits:{gt:0},unitPrice:{gt:1}}]}});
      const sorted=choices.map(c=>rows.find(p=>p.code===c));
      if (sorted.some(p=>!p||isAdultAssistantProduct(p))) return;
      return result("select",optionText(sorted.map(p=>p!),policy),{...remembered,compare:false});
    }
    if (intentPhoto === "request" && !subject && !prev && choices.length !== 1)
      return;
    raw =
      intentPhoto === "avoid"
        ? subject
        : !subject
          ? "precio"
          : /^(?:precio|cuanto|quiero|me interesa)\b/.test(subject)
            ? subject
            : "precio de " + subject;
  }
  let q = priceRequest(raw)
    .replace(/^(?:hola |buenos dias |buenas tardes )/, "")
    .replace(/ por favor$/, "");
  // A short service question must never become a fuzzy catalog match.
  if(locationQuestion(q)||hoursQuestion(q))return;
  if(policy?.catalog==="advisor" && /\bcatalogos?\b/.test(q))return;
  const filtered=wholesaleCatalog(q,policy);
  if(filtered)return result("notice",filtered,remembered);
  if(provinceInquiry(q)){
    if(prev||choices.length)
      return result("ask",(controls.destination==="classic"?"¿A qué ciudad o distrito lo enviamos?":destinationPrompt(policy))+" Una asesora cotizará el envío antes del pago.",{...remembered,delivery:"delivery",deliverySet:!prev,destination:undefined});
    return result("notice",provincePrompt(q,policy),remembered);
  }
  const more = !prev && !!last.search && choices.length>1 &&
    /^(?:y )?(?:otro modelo|otros modelos|otras opciones|son los unicos|hay otros|tienes otros modelos)$/.test(q);
  if (more) q="precio de "+last.search;
  if (!prev && !more && choices.length && /\b(?:xtreme|blackview|0\d{3,4}|piso|mesa|parante|pedestal)\b/.test(q)) {
    const items=(await identities()).filter(item=>choices.includes(item.code));
    if(items.length===choices.length) q=contextualModel(q,items)??q;
    if (/^0\d{3,4} (blue|pink|grey|gray|black)$/.test(q))
      return result("ask","¿Me confirmas el código del modelo? No coincide con las opciones que te mostré.",remembered);
  }
  const colors = channel==="WEB" && colorReply(q);
  if(channel==="WEB" && !prev && !last.box && last.unavailableRobot && companionShopping(last.unavailableRobot)?.model===last.unavailableRobot &&
     /^(?:lo |la |aun )?(?:tiene[ns]?|hay|hay stock|esta disponible|tienen stock|queda|quedan|en stock)$/.test(q))
    q=normalizeRequest(last.unavailableRobot);
  if (colors) {
    if(prev || last.box || last.detailChoice || last.technicalChoice)
      return result("notice","¿Para qué modelo deseas revisar el color? Tu pedido sigue igual.",remembered);
    const shade=colors.map(c=>c[0]).join(" o ");
    if(last.unavailableRobot && companionShopping(last.unavailableRobot)?.model===last.unavailableRobot)
      return result("ask","No tengo disponibilidad confirmada de "+last.unavailableRobot+" en "+shade+"."+
        (choices.length ? " Los robots que te mostré son alternativas. ¿Qué opción te interesa comparar?" : " ¿Te interesa ver otros robots de compañía?"),remembered);
    if(!choices.length)return result("ask","¿Qué producto buscas en "+shade+"? Puedes enviarme el modelo o una foto.",remembered);
    const variants=await tx.product.findMany({where:{AND:[filter(),{code:{in:choices},stockUnits:{gt:0},unitPrice:{gt:1}}]}});
    const matching=choices.flatMap(code=>variants.filter(p=>p.code===code && !isAdultAssistantProduct(p) &&
      colors.some(group=>words(p.name+" "+p.code).some(token=>group.includes(token)))));
    if(matching.length===1){
      const item=matching[0];
      return result("ask",safeName(item.name)+" ("+item.code+") · "+availablePrice(item)+
        "\n¿Te interesa este modelo?",{...remembered,choices:[item.code],compare:false,proposedQty:undefined});
    }
    if(matching.length>1)return result("select",optionText(matching,policy),{...remembered,choices:matching.map(p=>p.code),compare:false});
    return result("ask","No tengo confirmado el color "+shade+" en "+(choices.length===1?choices[0]:"esas opciones")+
      ". ¿Te sirve otro color o buscas un modelo específico?",remembered);
  }
  if (quoteFragment(q) || q==="para celular") {
    if (choices.length && /^(?:quiero |quisiera )?(?:de )?7 pulgadas$/.test(q)) {
      const priorItems=(await identities()).filter(p=>choices.includes(p.code));
      if (priorItems.length===choices.length && priorItems.every(p=>/\b(?:tablet|blackview link)\b/.test(normalizeRequest(p.name))))
        return planCart(tx,channel,"precio de tablet de 7 pulgadas",number,{},[],policy);
    }
    if (/\baspas\b/.test(q) && choices.length)
      return result("ask",q.includes("abiertas") ? "No tengo confirmado el tipo de aspas. ¿Lo buscas para techo, pared o pedestal?" :
        "¿Buscas aspas abiertas o protegidas? Dime también si lo quieres para techo, pared o pedestal.",remembered);
    const detail=q.match(/\b\d{1,2} pulgadas$/)?.[0];
    return result("ask",detail ? "¿Buscas una tablet de "+detail+" u otro producto? Dime el tipo para revisar la medida." :
      choices.length ? "¿Para cuál de las opciones buscas esa variante? Dime el código o número." :
      opted("variant")?"¿Qué modelo y color buscas para comprobar la variante?":"¿De qué producto buscas esa variante? Así reviso los modelos disponibles.",remembered);
  }
  if (prev && /^(?:cancelar|cancela|olvida|anula)(?: (?:el |mi )?pedido)?$/.test(q))
    return result("stop", "Dejé sin efecto el resumen. No se generó el pedido.");
  const confirm = orderConfirmation(raw);
  if (confirm) {
    if (!prev || !last.deliverySet || (confirm[1] && confirm[1].toUpperCase() !== prev.number))
      return result(
        "ask",
        prev && !last.deliverySet
          ? "¿Prefieres recojo en tienda o envío?"
          : "Primero revisemos tu pedido. ¿Qué producto y cuántas unidades quieres?",
        last,
      );
    if (prev.items.some((i) => i.mode === "box")) return result("carton", cartonReply);
    const checked = await verifyOrder(tx, prev, prev.number);
    return result("pay", "", { webOrder: checked, deliverySet: true });
  }
  if (hesitation(q))
    return result(
      "stop",
      opted("pause")?"De acuerdo, aquí estamos cuando lo necesites.":"De acuerdo. Cuando quieras retomarlo, dime qué producto buscas y reviso el precio y el stock.",
    );
  if (cartonRequest(raw)) {
    const cartonCode=prev?.items.length===1?prev.items[0].code:choices.length===1?choices[0]:undefined;
    return result("carton",cartonCode ? "Una asesora te confirmará las unidades y el precio por cajón de "+cartonCode+(opted("box")?". ¿Cuántos cajones necesitas y en qué ciudad?":". ¿Cuántos cajones necesitas?") : cartonReply,remembered);
  }
  if (
    !q ||
    /\d{8}|\b(?:no|nunca|devolucion|reembolso|reclamo|asesor|asesora|pague|abono|pago|comprobante|cancele|cancelar|transferi|ya compre|garantia|falla|boleta|factura)\b/.test(
      q,
    )
  )
    return;
  if (mentionsInactive(q)) return result("stop", reviewNotice);
  const held = reviewPrices.find((c) =>
    (" " + q.replace(/[^a-z0-9]+/g, " ") + " ").includes(" " + c.toLowerCase().replace(/-/g, " ") + " "),
  );
  if (
    held &&
    (await tx.product.findFirst({ where: { code: held, unitPrice: { lte: 1 } }, select: { id: true } }))
  )
    return result("stop", reviewNotice);
  if (/(?:^|\s)[−+-]\s*\d|\d\s*[-−+%]\s*(?:\d|$)/.test(raw)) return;
  const current = prev?.items.length === 1 ? prev.items[0] : undefined;
  const active = current?.code ?? (choices.length === 1 ? choices[0] : undefined);
  if (!prev && !last.box && !last.detailChoice && policy?.interpretNames !== false) {
    const repeat = choices.length > 1 && /^(?:(?:quiero|deseo|ver|dame|sus|los|y) )*precios?(?: por favor)?$/.test(q);
    const robots = companionShopping(q);
    if (repeat || robots) {
      const rows = await tx.product.findMany({
        where: repeat ? { AND:[filter(),{code:{in:choices},unitPrice:{gt:1},stockUnits:{gt:0}}] }
          : { AND:[filter(),{category:"Robots de compañía"}] },
        orderBy: [{unitPrice:"asc"},{code:"asc"}],
      });
      const available = rows.filter(p => p.stockUnits>0 && Number(p.unitPrice)>1 && !isAdultAssistantProduct(p));
      const model = robots?.model;
      const matches = model ? rows.filter(p => companionModel(p.name, model)) : [];
      const exact = available.filter(p => matches.includes(p));
      const unavailableRobot = model && !exact.length ? model : undefined;
      const askFirst = model && !exact.length && (controls.alternatives==="ask" || opted("stock"));
      const alternatives = model==="EMO Go Home"
        ? [...available].sort((a,b)=>Number(/\bemo ?[12]\b/i.test(b.name))-Number(/\bemo ?[12]\b/i.test(a.name))) : available;
      const options = askFirst ? [] : repeat ? choices.flatMap(c=>available.filter(p=>p.code===c))
        : (exact.length ? exact : alternatives).slice(0,Math.min(3,controls.cartLimit));
      if (repeat && options.length !== choices.length) return result("ask","Cambió la disponibilidad. ¿Qué modelo quieres revisar?",{});
      const intro = repeat && last.unavailableRobot ? "Estos precios corresponden a los robots alternativos.\n" : model && !exact.length
        ? (matches.length && matches.every(p=>p.stockUnits===0) ? model+" está agotado. 😔" : "No tengo stock confirmado de "+model+".")+
          (options.length ? " Estas son alternativas de compañía.\n" : "")
        : robots?.ai ? "Estos son robots de compañía. La función de IA se verifica por modelo.\n" : "";
      if (options.length > 1) return {...result("select",intro+optionText(options,policy),{
        ...(repeat ? remembered : {unavailableRobot}), choices:options.map(p=>p.code), compare:false,
      }), ...(intro ? {optionNote:intro} : {})};
      if (options.length === 1) {
        const p=options[0];
        return result("ask",intro+safeName(p.name)+" ("+p.code+") · "+
          availablePrice(p)+
          "\n¿Te interesa este modelo?",{choices:[p.code],compare:false,unavailableRobot});
      }
      if (model) return result("ask",intro+(askFirst && available.length ? " ¿Quieres ver modelos similares?" : " ¿Qué función necesitas para buscar una alternativa?"),{unavailableRobot});
    }
  }
  if(active && !last.box && /^(?:y )?es la mejor(?: que hay)?(?: en su genero)?$/.test(original))
    return result("ask","Depende de lo que necesites. ¿Qué valoras más para comparar este modelo con otros, el precio o el rendimiento?",remembered);
  if(!active && !choices.length && !prev && !last.box && !last.technicalChoice && !last.cameraChoice &&
      !last.detailChoice && !orderConfirmation(raw)){
    const request=purchaseDetails([raw]);
    if(request)return result("ask","¿De qué producto necesitas "+request.quantity+
      (request.quantity===1?" unidad":" unidades")+"? Dime el modelo o envíame una foto.",{
        pendingUnits:request.quantity,asking:true,budgetCents:last.budgetCents,
        ...(request.fulfillment?{delivery:request.fulfillment==="shipping"?"delivery" as const:"pickup" as const,
          deliverySet:true,destination:request.destination}:{})
      });
  }
  if(limit){
    const capped={...remembered,budgetCents:limit};
    if(!active || (prev&&!current) || last.box || last.detailChoice || current?.mode==="box")
      return result("ask","¿Qué modelo y cuántas unidades necesitas con ese presupuesto?",capped);
    const count=current?.quantity??last.quantity??1;
    const deal=await withinBudget(tx,active,count,limit);
    if(!deal)return result("ask","No encontré una opción comparable para esa cantidad dentro de "+money(limit)+(opted("budget")?". ¿Qué característica es indispensable para ti?":". ¿Qué característica podrías cambiar?"),capped);
    return result("ask",deal.text,{choices:[deal.code],budgetCents:limit,proposedQty:count,quantity:count,delivery:last.delivery,deliverySet:last.deliverySet,destination:last.destination});
  }
  if(active && !prev && !last.detailChoice){
    const bulk=/^(?:y )?si (?:me )?llevo ([1-9]\d{0,3})(?: unidades)? (?:a cuanto (?:sale|salen|queda|quedan)|cuanto (?:sale|salen|cuesta|cuestan)|cuanto seria)$/.exec(q);
    if(bulk) q=bulk[1]+" unidades";
    const combined=/^(?:(?:si |quiero |me llevo |dame |necesito ))*([1-9]\d{0,3}|uno|una|dos|tres|cuatro|cinco)(?: unidades?| piezas?)? (?:y |con |para )?(?:envio|delivery) (?:a |para )?([a-z]+(?: [a-z]+){0,3})$/.exec(q);
    if(combined){
      const place=deliveryDestination(combined[2]);
      if(place)return planCart(tx,channel,combined[1]+" unidades",number,{...remembered,delivery:"delivery",deliverySet:true,destination:place},[],policy);
      if(/^provincias?$/.test(combined[2]))return result("ask","¿A qué ciudad lo enviamos? Una asesora cotizará el envío antes del pago.",{...remembered,delivery:"delivery",deliverySet:true,quantity:Number(combined[1])||followQuantity(combined[1])});
    }
    if(last.delivery==="delivery" && !last.destination && deliveryDestination(q)){
      if(last.quantity)return planCart(tx,channel,last.quantity+" unidades",number,{...remembered,destination:deliveryDestination(q),deliverySet:true},[],policy);
      return result("ask","¿Cuántas unidades de "+active+" necesitas para "+deliveryDestination(q)+"?",{...remembered,destination:deliveryDestination(q),deliverySet:true});
    }
  }
  if (active && /^(?:funciona con internet para que pueda grabar|sirven? para cantar y hacer transmision|(?:quiero mas informacion porque )?veo se aplica hielo|se (?:le )?(?:aplica|pone) hielo)$/.test(q)) {
    const item = await tx.product.findFirst({where:{...filter(),code:active,stockUnits:{gt:0},unitPrice:{gt:1}},select:{...ASSISTANT_PRODUCT_SELECT,...publishedFields}});
    if (!item || isAdultAssistantProduct(item)) return;
    const card={...mapAssistantProduct(item,"S/"),...productSources(item)};
    const ice=q.includes("hielo"), recording=q.includes("grabar");
    const detail=productSpecs(card,ice?/^(?:funcion|enfriamiento)$/:recording?/^(?:grabacion|conectividad)$/:/^(?:microfono|audio)$/);
    const missing=ice?"si admite hielo":recording?"si necesita internet para grabar":"si sirve para cantar y transmitir en vivo";
    return result("ask",active+(detail?" · "+detail:"")+". No puedo confirmar "+missing+
      ". ¿Quieres que revise otro modelo que indique esa función?",remembered);
  }
  const followUp = !last.box && (choices.length || prev) ? followUpField(q) : undefined;
  if (followUp && prev && (!current || (active && choices.some(c => c !== active)))) {
    const codes = [...new Set([...prev.items.map(item => item.code), ...choices])];
    return result("ask", "¿De cuál modelo quieres ese dato? " + codes.join(" o ") + ".", remembered);
  }
  if (choices.length>1 && !prev && (followUp || /^(?:y )?(?:sus |las |que )?(?:caracteristicas|especificaciones(?: tecnicas)?)(?: tienen)?$/.test(q)))
    return result("ask","¿De cuál quieres las características? "+choices.map((c,i)=>(i+1)+". "+c).join(" · "),{...remembered,detailChoice:true,detailQuestion:followUp ? q : undefined});
  const ordinal = last.detailChoice && /^(?:(?:la|el|opcion) )*([123]|primer[oa]?|segund[oa]|tercer[oa]?)(?: por favor)?$/.exec(q);
  const detailIndex = ordinal
    ? Number(ordinal[1].replace(/^primer.*$/, "1").replace(/^segund.*$/, "2").replace(/^tercer.*$/, "3")) - 1
    : last.detailChoice ? choices.findIndex(code => normalizeRequest(code) === q) : -1;
  if (detailIndex>=0 && choices[detailIndex] && !prev) {
    const chosen={...remembered,detailChoice:false,detailQuestion:undefined,choices:[choices[detailIndex]],compare:false};
    const question = last.detailQuestion && followUpField(last.detailQuestion) ? last.detailQuestion : "características";
    return await planCart(tx,channel,question,number,chosen,[],policy) ??
      result("ask","No tengo características verificadas de "+choices[detailIndex]+". ¿Qué dato necesitas confirmar?",chosen);
  }
  if (/^(?:me indica(?:s)? |me puede indicar )?a que hora (?:se puede|puedo|podria) (?:pasar|ir|recoger)(?: por| a| en)?(?: la)? tienda$/.test(q)) {
    const settings = await tx.storeSettings.findUnique({where:{id:1},select:{supportHours:true}});
    if (settings?.supportHours?.trim()) return result("notice",settings.supportHours.trim()+
      "\nSi ya hiciste el pedido, comparte el número para revisar el recojo antes de venir.",remembered);
  }
  if (!prev && /^(?:tienes? |tienen? |me mandas |quiero )?catalogo(?: con precios)?(?: de)? (?:[a-z ]{4,100})$/.test(q)) {
    const groups = [...new Set(q.match(/\b(?:tablets?|consolas?|robots?|ventiladores|parlantes|audifonos|camaras|proyectores)\b/g))];
    if (groups.length>=2 && !/\b(?:no|sin|excepto|pago|pedido|envio)\b/.test(q))
      return result("notice","Aquí tienes el catálogo con precios "+catalogPortalUrl+
        "\nTambién puedo cotizar por aquí. ¿Por cuál empezamos, "+groups.join(", ")+"?",remembered);
  }
  const youtube = /^(?:y |este |la tablet )?(?:tiene|trae|viene con|soporta|se puede ver) you ?tube( kids)?$/.test(q);
  if (youtube && !active)
    return result("ask","¿Qué modelo quieres revisar para YouTube? Dime el código o envíame la foto de la caja.",remembered);
  const specAsk =
    /^(?:y |sus |que |dame |me das |pasame |cuales son |las |todas |la )*(?:caracteristicas|especificaciones(?: tecnicas)?|ficha tecnica)(?: completas?| tiene)?(?: (?:de |del |el |la )*([a-z]{1,6}\d{1,7}[a-z]?))?$/.exec(
      q,
    );
  const feature = specificFeature(q);
  const includes = contentsInquiry(raw);
  const photoAsk = youtube ? {phrase:q.endsWith("kids") ? "youtube kids" : "youtube",code:undefined,quantity:false} :
    !specAsk && !feature && !includes && !followUp ? photoQuestion(q) : undefined;
  const specs = !!specAsk || !!feature || !!photoAsk || !!followUp;
  const requested = specAsk?.[1] ?? feature?.code ?? photoAsk?.code ?? includes?.subject;
  const explicit =
    requested && /^[a-z]{1,6}\d{1,7}[a-z]?$/.test(requested) ? requested.toUpperCase() : undefined;
  if (explicit && active && explicit !== active) return;
  const target = explicit ?? active;
  if (
    target &&
    !last.compare &&
    !last.choices?.slice(1).length &&
    (specs || (includes && (!includes.subject || explicit) && !includes.quantity))
  ) {
    const row = await tx.product.findFirst({
      where: { ...filter(), code: target, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
      select: { ...ASSISTANT_PRODUCT_SELECT, ...publishedFields },
    });
    if (!row || isAdultAssistantProduct(row)) return;
    const card = { ...mapAssistantProduct(row, "S/"), ...productSources(row) };
    if (specs && !row.technicalSpecs?.trim() && !youtube && !followUp) return;
    // "Tiene base estable" can refer to a property without requesting a box
    // inventory. Keep a confirmed accessory first and never infer inclusion.
    const contents =
      !specs && includes && !contentsEvidence(card, includes).partial ? verifiedContents(card) : undefined;
    const property =
      !contents && includes?.possession && row.technicalSpecs?.trim() ? photoQuestion(q) : undefined;
    const list = specs
      ? productSpecs(card, followUp?.match ?? feature?.match, photoAsk?.phrase, !!specAsk && (/\b(?:todas|completas?)\b/.test(q) || (opted("specs") && !feature && !photoAsk)), photoAsk?.quantity)
      : contents || (property && productSpecs(card, undefined, property.phrase));
    if (!list && youtube) return result("ask","La ficha de "+target+
      " no confirma esa función. ¿Te interesa que YouTube venga instalado o que se pueda instalar?",remembered);
    const missing = followUp && (!list || (followUp.duration && !/\d[\d.,]*\s*(?:horas?|h|hrs?|min(?:utos?)?)\b/i.test(list)));
    if (!list && !missing) return;
    const detail = missing
      ? "La ficha de " + target + " no confirma " + followUp.label + "."
      : !contents
      ? safeName(row.name) + " (" + target + ")\n" + list + "."
      : "Este modelo (" + target + ") incluye " + list + ".";
    if (prev) {
      const fresh = await verifyOrder(tx, prev, prev.number);
      return result("summary", detail + "\n" + cartSummary(fresh, !!last.deliverySet), {
        ...last,
        webOrder: fresh,
      });
    }
    const next = missing ? "¿Qué otro dato te gustaría revisar?" : "¿Cuántas unidades deseas?";
    return result("ask", detail + "\n" + next, { ...remembered, choices: [target] });
  }
  if (
    last.extra &&
    current &&
    /^(?:agrega|agregar|anade|suma)(?: una?| la)?(?: memoria| tarjeta| micro ?sd)?$/.test(q)
  ) {
    const live = await memoryOption(tx, current.code);
    if (!live || live.code !== last.extra)
      return result("ask", "Necesito volver a comprobar la memoria antes de agregarla.", last);
    q = "agrega 1 " + live.code.toLowerCase();
  }
  if (addOnQuestion(q) && active) {
    const extra = await memoryOption(tx, active);
    return result(
      "ask",
      extra
        ? extra.text +
            (current
              ? " Si ya verificaste la velocidad, escribe «agrega la memoria» para ver el subtotal."
              : "")
        : opted("accessory") ? "¿Me envías una foto o el código del accesorio para comprobar si sirve con "+active+"?" : "¿Qué accesorio buscas para " + active + "? Puedo revisar el modelo antes de agregarlo.",
      { ...remembered, extra: extra?.code },
    );
  }
  if (objection(q)) {
    if (prev && !current)
      return result("ask", "¿De qué producto del pedido quieres revisar el precio?", last);
    if (!active)
      return result(
        "ask",
        choices.length > 1
          ? "¿Cuál de las opciones quieres comparar? Dime el número."
          : "¿Qué modelo y presupuesto tienes en mente?",
        remembered,
      );
    const count = current?.quantity ?? last.quantity ?? 1;
    const answer = await budgetOption(tx, active, count,policy?.training?.objection);
    if (!answer)
      return result(
        "ask",
        "Voy a necesitar otra opción. ¿Qué modelo y presupuesto tienes en mente?",
        remembered,
      );
    if (!answer.code) return result("ask", answer.text, remembered);
    return result("select", answer.text, {
      choices: [active, answer.code],
      quantity: count,
      compare: true,
      delivery: last.delivery ?? prev?.delivery,
      deliverySet: last.deliverySet,
      destination: last.destination,
    });
  }
  if (readyToBuy(q)) {
    if (prev) {
      const fresh = await verifyOrder(tx, prev, prev.number);
      return result("summary", cartSummary(fresh, !!last.deliverySet), { ...last, webOrder: fresh });
    }
    if(!opted("units") && choices.length===1 && !last.detailChoice && !last.box && !last.quantity)
      return result("ask","¿Te preparo una unidad de "+choices[0]+"? Si deseas otra cantidad, dime cuántas.",{...remembered,proposedQty:1});
    if (choices.length)
      return result(
        "ask",
        choices.length === 1
          ? "¿Cuántas unidades de " + choices[0] + " deseas?"
          : opted("number") ? "¿Qué modelo quieres llevar? Dime el número de opción o su código." : "¿Qué opción quieres llevar? Elige el número de modelo.",
        remembered,
      );
    if (!/^(?:me interesa(?: .*)?|este deseo|quiero este producto)$/.test(q))
      return result(
        "ask",
        opted("order") ? "¿Qué producto y cuántas unidades deseas? ¿Prefieres recojo en tienda o envío?" : "¿Qué producto quieres y cuántas unidades? Puedes describirlo o enviar una foto.",
        last,
      );
    return;
  }
  if (prev?.items.some((i) => i.mode === "box") || last.box) return result("carton", cartonReply);
  const orderHere = /^(?:(?:tienes?|tienen|me mandas|me pasas) (?:el |un )?catalogo(?: con precios)?(?: y)? )?(?:puedo|podria|se puede) (?:comprar|pedir|(?:hacer|realizar|registrar) (?:un |mi |el )?pedidos?) (?:por (?:este medio|este chat|aqui|aca|chat)|aqui|aca|en este chat)$/.test(q);
  if (orderHere && !prev) {
    const link = q.includes("catalogo") ? "\nCatálogo con precios "+catalogPortalUrl : "";
    return result("notice","Sí, puedes hacer tu pedido aquí mismo."+link+"\n"+
      (choices.length>1 ? "¿Qué opción prefieres y cuántas unidades?" :
        active ? "¿Cuántas unidades de "+active+" deseas?" : opted("order") ? "¿Qué producto y cuántas unidades deseas? ¿Prefieres recojo en tienda o envío?" : "¿Qué producto y cuántas unidades deseas?"),remembered);
  }
  if (/\b(?:catalogo|catalogos)\b/.test(q)) {
    const scope = catalogRequest(q);
    if (channel !== "WHATSAPP" || !scope || !(scope.general || scope.filter)) return;
    if(scope.general)return result("notice",catalogAnswer("catalog",policy),last);
    return result(
      "notice",
      "Aquí tienes el catálogo " +
        catalogPortalUrl +
        (scope.filter ? searchLink(scope.filter, scope.max) || "" : "") +
        "\n¿Qué modelo y cuántas unidades deseas?",
      last,
    );
  }
  const region = /(?:^| )(?:(?:envio|delivery) )?(?:a|al|para el|para) ([a-z]+(?: [a-z]+){0,3})$/.exec(q);
  const city = region
    ? deliveryDestination(region[1])
    : prev && (prev.delivery === "delivery" || last.delivery==="delivery")
      ? deliveryDestination(q)
      : undefined;
  const destination = city || last.destination;
  const deliveryChoice =
    /^(?:envio|delivery|envio a domicilio)$/.test(q) || (city && /^(?:envio|delivery) (?:a|para) /.test(q));
  if (shippingQuestion(q) && !(deliveryChoice && (prev || last.choices?.length)))
    return result(
      prev ? "summary" : "notice",
      (policy?.shipping ? policy.shipping+" "+shippingTerms : shippingTerms) +
        (prev
          ? "\n" + cartSummary(prev, !!last.deliverySet)
          : opted("shipping") && !city && controls.destination==="classic" ? " ¿Qué producto, cuántas unidades y a qué ciudad o distrito lo enviamos?"
          : controls.destination==="classic" || city ? " ¿Qué producto y cuántas unidades necesitas?" : " "+destinationPrompt(policy)),
      last,
    );
  if (/\b(?:incluye|trae|contiene|accesorios|fotos?|imagenes?|cajas?|cajones?|cajon)\b/.test(q)) return;
  if (prev && /^(?:confimo|confrimo|comfirmo|confirno|confiemo|confirma)(?: (?:mi |el )?pedido)?$/.test(q))
    return result("summary", "Aún no confirmé tu compra.\n" + cartSummary(prev, !!last.deliverySet), last);
  if (wholesaleQuestion(q)) {
    if (!active && !prev) return result("ask", volumeReply, remembered);
    q = "precio por mayor";
  }
  // An opening SKU is a price inquiry only for an exact public item. Never
  // reinterpret order numbers, quantities or fuzzy matches as an item.
  if (!prev && !choices.length && !last.box && !last.pendingUnits && policy?.interpretNames!==false &&
      channel==="WEB" && /^(?!p\d)[a-z]{1,5}\d{2,6}(?:-[a-z0-9]{1,12})?$/i.test(raw.trim())) {
    const sku=raw.trim().toUpperCase();
    const item=await tx.product.findFirst({where:{...filter(),code:sku,stockUnits:{gt:0},unitPrice:{gt:1}}});
    if(!item || item.code!==sku || isAdultAssistantProduct(item))return;
    return result("ask",safeName(item.name)+" ("+item.code+")\n"+
      availablePrice(item)+
      "\n¿Cuántas unidades deseas?",{choices:[item.code]});
  }
  if (!prev && !choices.length && ((channel === "WEB" && cartCategory(q)) ||
      /^(?:soporte|funda|protector|estuche|cargador|cable) (?:de|para) (?:tablet|celular|laptop|parlante|microfono)s?$/.test(q)))
    q = "precio de "+q;
  const priceAsk =
    /\b(?:precios?|cuanto (?:esta|vale|cuesta|sale|estan|cuestan)|por mayor|al por mayor|mayorista|descuento|por unidad|al por menor|por menor)\b/.test(
      q,
    );
  const wantsDelivery = !!city || /\b(?:envio|delivery|a domicilio)\b/.test(q);
  const pickup = /\b(?:recojo|recoger|recogerlo|retiro)\b/.test(q);
  if (wantsDelivery && pickup) return;
  const delivery = wantsDelivery
    ? "delivery"
    : pickup
      ? "pickup"
      : (last.delivery ?? prev?.delivery ?? "pickup");
  const deliverySet = Boolean(wantsDelivery || pickup || last.deliverySet);
  const newItem = /^(?:agrega|agregar|anade|tambien quiero|suma)\b/.test(q);
  const sales =
    priceAsk || (!prev && /^consulta por (?!mi pedido\b|envio\b|pago\b|garantia\b)[a-z]/.test(q)) ||
    /^(?:quiero|me llevo|me interesa|quisiera|deseo|mandame|dame|necesito|comprar|pedido|voy a llevar|me lo llevo|lo quiero|hacer un pedido|realizar un pedido|quiero comprar|precio|cuanto cuesta|tienen)\b/.test(
      q,
    );
  const choiceWithUnits =
    choices.length > 1 &&
    /^(?:(?:quiero|deseo|me llevo) )?(?:(?:el|la) )?(?:opcion )?([123]|primer[oa]?|segund[oa]|tercer[oa]?) (?:por |x |quiero |dame )?([1-9]\d{0,3}) (?:unidades?|unds?|unids?|piezas?)$/.exec(
      q,
    );
  const picking =
    choiceWithUnits ||
    /^(?:quiero (?:el |la ))?(?:el |la |opcion )*([123]|primer[oa]?|segund[oa]|tercer[oa]?)(?: por favor)?$/.exec(
      q,
    );
  const selected =
    picking && choices.length > 1
      ? choices[
          Number(
            picking[1]
              .replace(/^primer.*$/, "1")
              .replace(/^segund.*$/, "2")
              .replace(/^tercer.*$/, "3"),
          ) - 1
        ]
      : "";
  if (picking && choices.length > 1 && !selected)
    return result(
      "ask",
      "Elige una de las opciones disponibles, del 1 al " + choices.length + ".",
      remembered,
    );
  const turnText = (city ? q.slice(0, region?.index ?? 0) : q)
    .replace(/(?: (?:con|para|por))? (?:envio|delivery|recojo(?: en tienda)?)$/, "")
    .trim();
  const follow =
    active && !newItem && !selected && !/[-+−%]|\d\s*[-/]\s*\d/.test(raw)
      ? followQuantity(turnText)
      : undefined;
  const clean = follow
    ? String(follow)
    : (city ? q.slice(0, region?.index ?? 0) : q)
        .replace(/^consulta por /, "")
        .replace(
          /\b(?:al |por |x )?mayor y (?:al |por |x )?menor\b|\b(?:por |x )?(?:unidad|menor) y (?:al |por |x )?mayor\b/g,
          "por mayor",
        )
        .replace(
          /\b(?:este|esta|ese|esa) (?=ventilador|parlante|audifono|tablet|proyector|camara|cargador)/g,
          "",
        )
        .replace(/^y (?:el |los )?(?=precios?|cuanto|por mayor|al por mayor|mayorista)/, "")
        .replace(
          /\b(?:y |el |los |que |cual es el |me das |mejor |me das el )?(?:precios?(?: (?:de venta|unitarios?|mayoristas?|por favor))?|cuanto (?:esta|vale|cuesta|sale|estan|cuestan)|(?:al )?(?:por|x) (?:mayor|menor|unidad)|mayorista|descuento)\b/g,
          " ",
        )
        .replace(/^\s*(?:y |e )?(?:(?:por |x )?(?:unidad|und|unid)|al detalle|al detal)(?: |$)/, "")
        .replace(/^\s*y\s+/, "")
        .replace(/\b(?:con|para|en|por)$/, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(
          /^(?:agrega|agregar|anade|tambien quiero|suma|quiero|me llevo|me interesa|quisiera|deseo|mandame|dame|necesito|pedido|voy a llevar|me lo llevo|lo quiero|hacer un pedido|precio|cuanto cuesta|tienen) ?/,
          "",
        )
        .replace(/^(?:comprar|pedir|llevar|(?:hacer|realizar) (?:un|mi) pedido|un pedido|mi pedido) ?/, "")
        .replace(
          /\b(?:para |con |en |por )?(?:recojo(?: en tienda)?|recoger(?:lo)?(?: en tienda)?|retiro|delivery|envio|a domicilio)\b/g,
          " ",
        )
        .trim();
  const amount =
    /^(\d{1,5}|uno?|una|dos|tres|cuatro|cinco|seis|diez)(?:\s+(?:unidad(?:es)?|unds?|cajas?|piezas?|unid))?(?:\s+|$)/.exec(
      clean,
    );
  const written: Record<string, number> = {
    un: 1,
    una: 1,
    uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    diez: 10,
  };
  const qty = choiceWithUnits
    ? Number(choiceWithUnits[2])
    : amount && !selected
      ? Number(amount[1]) || written[amount[1]]
      : undefined;
  const box = false;
  const intent =
    sales || !!last.asking || newItem || !!selected || !!qty || !!(prev && (wantsDelivery || pickup));
  if (choices.length > 1 && qty && !selected && !clean.slice(amount?.[0].length || 0).trim())
    return result("ask", "¿Qué opción quieres para " + qty + " unidades? Elige el número de modelo.", {
      ...remembered,
      quantity: qty,
    });
  if (!intent && !choices.length && /\b(?:direccion|ubicacion|envias?|envian|envios?|provincia|horarios?|delivery|flete|garantia|abren|cierran|atienden|atiende|pagar|plin|yape|bcp|interbank|cuenta|reclamo)\b/.test(q))return;
  if (!intent && channel !== "WHATSAPP" && !last.choices?.length) return;
  if (!intent && !last.choices?.length && q.split(" ").length > 10) return;
  if (/^(?:hola|ok|ya|si|gracias|listo|buenas|todo bien|muchas gracias|ok gracias)$/.test(q)) return;
  if (amount && !qty && !selected) return;
  const query = (selected ? "" : clean.slice(amount?.[0].length || 0))
    .replace(/^(?:de |el |la |del |las |los )+/, "")
    .trim();
  const terms = words(query).filter(
    (w) =>
      w &&
      !["de", "del", "en", "el", "la", "los", "las", "con", "para", "color", "codigo", "modelo"].includes(w),
  );
  let code = selected || (!terms.length && choices.length === 1 ? choices[0] : undefined);
  if(!prev&&!choices.length&&/^(?:que precio tiene|que precio tienen|cuanto (?:esta|vale|cuesta)|precios?|el precio)$/.test(q))
    return result("ask",pricePrompt(policy),last);
  if (priceAsk && prev && !terms.length && !newItem && !selected && !qty && !pickup && !wantsDelivery) {
    const fresh = await verifyOrder(tx, prev, prev.number);
    return result("summary", cartSummary(fresh, !!last.deliverySet), { ...last, webOrder: fresh });
  }
  if (
    priceAsk &&
    (!terms.length ||
      /^(?:a partir de |desde )?cuantas? (?:piezas |unidades )?(?:es |aplica )?(?:el )?(?:precio )?(?:por mayor|mayorista)$/.test(
        q,
      )) &&
    !code &&
    !prev &&
    !choices.length &&
    !qty
  )
    return result("ask", /\b(?:mayor|mayorista|mayoreo)\b/.test(q) ? volumeReply : pricePrompt(policy), last);
  const lineChange = prev && !terms.length && !newItem && !selected;
  if (!code && terms.length && productQueryTerms(query).length && !/\b(?:y|mas|o)\b/.test(query)) {
    const candidates = await identities();
    const key = query.replace(/[^a-z0-9]/g, "");
    const exact = candidates.filter((p) => p.code.toLowerCase().replace(/[^a-z0-9]/g, "") === key);
    const matching = exact.length
      ? exact
      : candidates.filter((p) => {
          if (more && choices.includes(p.code)) return false;
          if (!quoteIdentity(p,query)) return false;
          const name = words(safeName(p.name)).map(unit);
          if(query==="ventilador piso mesa") return fanPosition(p).floor||fanPosition(p).table;
          if(query==="ventilador pedestal 16 18") return fanPosition(p).stand &&
            /(?:^|[^\d.,])(?:16|18)\s*(?:"|”|pulgadas?\b)/i.test(p.name+" "+(p.technicalSpecs??""));
          if(query==="tablet de 7 pulgadas") return matchesCatalogProductFamily(p,"tablet") &&
            /(?:^|[^\d.,])7\s*(?:"|”|pulgadas?\b)/i.test(p.name+" "+(p.technicalSpecs??""));
          if (/\bmaquinas? (?:para (?:hacer )?|de )?hielo\b/.test(query) && !/\d/.test(query) &&
              /^(?:maquinas?|para|hacer|de|hielo|informacion|sobre|la|que|tiene| )+$/.test(query)) return true;
          return (terms.every((t) => name.includes(unit(t))) && matchesCatalogProductFamily(p,query)) ||
            matchesProductQuery(p, query);
        });
    const eligible=matching.filter(p=>!isAdultAssistantProduct(p));
    const matches = !eligible.length
      ? []
      : await tx.product.findMany({
          where: {
            AND: [
              filter(),
              { stockUnits: { gt: 0 }, unitPrice: { gt: 0 }, id: { in: eligible.map((p) => p.id) } },
            ],
          },
          select: {
            name: true,
            code: true,
            unitPrice: true,
            wholesalePrice: true,
            wholesaleMinQty: true,
            stockUnits: true,
            technicalSpecs: true,
            category: true,
            brand: true,
          },
        }).then(rows=>rows.filter(p=>!isAdultAssistantProduct(p)));
    if (more && !matches.length)
      return result("ask","No encontré otro modelo disponible con esos requisitos. ¿Qué característica podría variar o qué presupuesto tienes?",remembered);
    if (matches.length === 1) code = matches[0].code;
    else if (matches.length > 1) {
      const sorted=matches.sort((a,b)=>b.stockUnits-a.stockUnits || a.code.localeCompare(b.code));
      const ranked=exact.length?sorted:priority(sorted,query,policy);
      const options = (ranked===sorted?variedOptions(sorted,query):ranked).slice(0,controls.cartLimit);
      return result(
        "select",
        optionText(options,policy),
        {
          choices: options.map((o) => o.code),
          ...(last.budgetCents && !choices.length ? {budgetCents:last.budgetCents}:{}),
          ...(!exact.length && cartCategory(query) ? {search:query} : {}),
          quantity: qty ?? last.pendingUnits ?? 1,
          box,
          delivery,
          deliverySet,
          ...(destination ? { destination } : {}),
          ...(prev && newItem ? { webOrder: prev } : {}),
        },
      );
    }
  }
  if (lineChange && (pickup || wantsDelivery || qty)) {
    if (qty && prev.items.length !== 1)
      return result("ask", "¿De qué producto quieres cambiar la cantidad? Indícame el código.", last);
    if (qty) code = prev.items[0].code;
  } else if (!code) {
    if (!prev && !choices.length && q==="precio de robot eilik")return;
    if (!intent || (!sales && !newItem && !choices.length && !prev)) return;
    if (terms.length && channel !== "WHATSAPP" && !prev && !newItem && !last.asking) return;
    return result(
      "ask",
      choices.length > 1
        ? "¿Qué modelo prefieres? Indica el número de opción o el código."
        : "¿Qué producto quieres pedir? Dime el modelo o descríbelo e indica la cantidad.",
      last,
    );
  }
  if (!intent && !code) return;
  const inputs = (prev && (newItem || lineChange || selected) ? prev.items : []).map((i) => ({
    code: i.code,
    quantity: i.quantity,
    mode: i.mode,
  }));
  if (code) {
    const mode = "unit" as const;
    const quantity = qty ?? (last.choices?.includes(code) ? last.quantity : undefined) ?? last.pendingUnits ?? 1;
    const same = inputs.find((i) => i.code === code && i.mode === mode);
    if (same) same.quantity = newItem || selected ? same.quantity + quantity : quantity;
    else inputs.push({ code, quantity, mode });
  }
  if (opted("cart") && inputs.length>3 && inputs.length>(prev?.items.length??0))
    return result("ask","Puedo preparar hasta tres productos distintos por pedido. ¿Cuáles prefieres?",last);
  if (!inputs.length || inputs.length > 5)
    return result("ask", "Puedo preparar hasta cinco productos distintos por pedido.", last);
  const rows = await tx.product.findMany({
    where: { AND: [filter(), { code: { in: inputs.map((i) => i.code) } }] },
  });
  if(rows.some(row=>isAdultAssistantProduct(row)))return;
  // A smaller quantity may lose the wholesale price. Recalculate before
  // proposing it and require a reply before creating even a summary.
  const available=rows.length===1 && inputs.length===1 && !prev && !newItem &&
    inputs[0].mode==="unit" && inputs[0].code===rows[0].code ? rows[0] : undefined;
  if(available && available.stockUnits>0 && available.stockUnits<inputs[0].quantity &&
     Number(available.unitPrice)>1 && available.stockUnits<=999){
    const quantity=available.stockUnits;
    const each=Math.round(100*orderUnitPrice({mode:"unit",quantity,
      unitPrice:Number(available.unitPrice),boxPrice:Number(available.boxPrice),
      wholesaleMinQty:available.wholesaleMinQty,
      wholesalePrice:available.wholesalePrice===null?null:Number(available.wholesalePrice)}));
    const total=each*quantity;
    if(!Number.isSafeInteger(total)||each<=100)throw new WebOrderConflict("Precio pendiente de revisión.");
    const count=quantity===1?"una unidad":quantity+" unidades";
    const over=last.budgetCents && total>last.budgetCents;
    const offer=quantity===1?"Queda una unidad a "+money(each):
      "Quedan "+quantity+" unidades a "+money(each)+" c/u. Total de productos "+money(total);
    const ask=over?"Supera tu presupuesto. ¿Buscamos otra opción?":
      policy?.training?.closing==="interest"?closingQuestion(policy,"¿Te interesa este modelo?"):
      opted("units")||policy?.training?.closing==="quantity"?"¿Cuántas unidades deseas?":
      "¿Te preparo "+count+" de "+available.code+"?";
    return result("ask",safeName(available.name)+" ("+available.code+")\n"+offer+". "+ask,
      {choices:[available.code],delivery,deliverySet,destination,budgetCents:last.budgetCents,
       ...(!over && ask.startsWith("¿Te preparo")?{proposedQty:quantity}:{})});
  }
  const items = inputs.map((i) => {
    const p = rows.find((r) => r.code === i.code);
    if (!p) throw new WebOrderConflict("Producto no disponible.");
    if (i.quantity > p.stockUnits)
      throw new WebOrderConflict("Solo hay " + p.stockUnits + (p.stockUnits===1?" unidad de ":" unidades de ") + p.code + ".");
    const priceCents = Math.round(
      100 *
        orderUnitPrice({
          ...i,
          unitPrice: Number(p.unitPrice),
          boxPrice: Number(p.boxPrice),
          wholesaleMinQty: p.wholesaleMinQty,
          wholesalePrice: p.wholesalePrice === null ? null : Number(p.wholesalePrice),
        }),
    );
    return { ...i, priceCents, unitsPerBox: i.mode === "box" ? p.unitsPerBox : null };
  });
  const totalCents = items.reduce(
    (sum, i) => sum + i.priceCents * i.quantity,
    delivery === "delivery" ? webDeliveryCents : 0,
  );
  const note = delivery === "delivery" && destination ? "Destino solicitado · " + destination : "";
  const order = await verifyOrder(tx, { items, delivery, note, totalCents }, number);
  const ceiling=last.budgetCents && (!choices.length || (code && choices.includes(code))) && !newItem
    ? last.budgetCents : undefined;
  if(ceiling && order.subtotalCents>ceiling && order.items.length===1){
    const item=order.items[0];
    return result("ask",item.quantity+" × "+item.code+" suman "+money(order.subtotalCents)+
      " en productos. Tu presupuesto es "+money(ceiling)+". ¿Prefieres menos unidades o una alternativa más económica?",
      {choices:[item.code],quantity:item.quantity,budgetCents:ceiling,delivery,deliverySet,destination});
  }
  if ((priceAsk || !intent || /^(?:tienen|tienes|hay|venden)\b/.test(q) || /\b(?:informacion|(?:quiero|quisiera) saber|consulta por)\b/.test(q)) && !qty && !last.pendingUnits && !selected && !newItem && !lineChange && order.items.length === 1) {
    const item = order.items[0],
      stock = rows[0].stockUnits;
    const low = !!item.wholesaleMin && stock < item.wholesaleMin;
    const price = low ? money(item.unitCents!)+" por unidad." : priceText(item.unitCents!, item.wholesaleCents, item.wholesaleMin);
    const fact=sellingPoint(rows[0]);
    const point=controls.detail && fact;
    const suggestOne=!opted("units") && !!fact && !prev && !last.quantity && !last.detailChoice && !/\b(?:mayor|mayorista|descuento|caja|cajon)\b/.test(q);
    return result(
      "ask",
      safeName(item.name) +
        " (" +
        item.code +
        ")\n" +
        price +
        (low ? (stock===1?" Queda 1 unidad.":" Quedan "+stock+" unidades.") : "") +
        (point?"\n"+point+".":"")+
        "\n"+closingQuestion(policy,suggestOne?"¿Te preparo una unidad de "+item.code+"?":"¿Cuántas unidades deseas?"),
      { choices: [item.code], ...(ceiling?{budgetCents:ceiling}:{}), ...(suggestOne && (!policy?.training || policy.training.closing==="auto")?{proposedQty:1}:{}), delivery, deliverySet, ...(destination ? { destination } : {}) },
    );
  }
  return result("summary", cartSummary(order, deliverySet), {
    webOrder: order,
    ...(ceiling?{budgetCents:ceiling}:{}),
    deliverySet,
    ...(note ? { destination } : {}),
  });
}
