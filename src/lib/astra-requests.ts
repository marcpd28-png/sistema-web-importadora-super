import type { Context } from "./astra-decision";
import { words, type Policy } from "./astra-policy";
import { isHumanAssistanceRequest } from "./super-bot";
import { catalogFamilyKey } from "./catalog-product-family";
import { isStoreHoursQuestion } from "./store-hours";

const quantities: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  veinte: 20,
};
const count = "([1-9]\\d{0,3}|" + Object.keys(quantities).join("|") + ")";
const units = "(unidades?|unidad|unds?|uds?|piezas?|docenas?)";
const codePattern = /\b(?![xX]\d+\b)[A-Za-z]{1,6}[-_]?\d{2,6}[A-Za-z]?(?:-[A-Za-z0-9]+)*\b/g;
const reset =
  /\b(olvida(?:lo| lo anterior)?|otra cosa|cambiando de tema|otro producto|empezar de nuevo|nueva consulta|ya no quiero)\b/;
const correction = /\b(mejor|quise decir|corrijo|en realidad|perdon|en vez de|cambia|cambialo|solo quiero)\b/;
const pricing =
  /\b(q?precios?|cuanto cuesta[n]?|cuanto (?:esta|vale|sale)[ns]?|a como|cotiz[a-z]*|cost[oas]|cuanto (?:es|por)|cuanto me sale[n]?|total)\b/;
const available = /\b(stock|disponibilidad|disponibles?|cuant[oa]s quedan|existencias|hay unidades)\b/;
const wholesale = /\b(por mayor|x mayor|al mayor|mayorista|docenas?|caja cerrada|por caja)\b/;
const technical =
  /\b(garantia|soporta|medidas?|mide|pesa|peso|talla|material|potencia|voltaje|capacidad|bateria|duracion|compatible|incluye|funciona|resiste|autonomia|dimensiones|tamano|colores|especificaciones|caracteristicas|litros|watts|impermeable)\b/;

// Only after a single Astra offer. Unlike requestedQuantity, the entire
// message must describe one quantity, with no other model, range or amount.
const offerCount = new RegExp("^" + count + "(?: (unidades|unidad|unids?|unds?|uds?|piezas?|docenas?))?$");
export function offerQuantity(normalized: string) {
  const value = normalized
    .replace(/^(?:y |si )/, "")
    .replace(/^(?:cuanto (?:me )?(?:costarian?|saldrian?|quedan?|serian?)|si llevo) (?:las? |los? )?/,"")
    .replace(/^(?:mejor |en realidad |solo )/, "")
    .replace(/^(?:cuanto (?:es|serian?|(?:me )?salen?|cuestan?)|a como(?: me salen?)?|precio|total) (?:por |para |si (?:me )?llevo )?/, "")
    .replace(/^cuanto por /, "")
    .replace(/^(?:quiero llevar|quiero comprar|me interesan|me das|quiero|quisiera|deseo|dame|deme|necesito|(?:me )?(?:llevo|llevare)|serian?|por|para) /, "")
    .replace(/ (?:por favor|mejor|cuanto (?:es|serian?|(?:me )?salen?|cuestan?))$/, "")
    .replace(/^(\d+)(unids?|unds?|uds?|unidades|unidad)$/, "$1 $2");
  if (value === "media docena") return 6;
  if (value === "la docena") return 12;
  const match = offerCount.exec(value);
  if (!match) return;
  const n = (Number(match[1]) || quantities[match[1]]) * (match[2]?.startsWith("docena") ? 12 : 1);
  if (n <= 999) return n;
}

export function requestedQuantity(text: string, code?: string) {
  const value = words(text);
  if (
    /\d[.,]\d/.test(text) ||
    /\b\d+\s*-\s*\d+\s*(?:unid|und|ud|pieza)/i.test(text) ||
    new RegExp("\\b" + count + " (?:o|a|y|hasta) " + count + "\\b").test(value)
  )
    return;
  const byUnits = new RegExp("\\b" + count + "\\s*" + units + "\\b", "g");
  const matches = [...value.matchAll(byUnits)];
  if (matches.length > 1) return;
  if (!matches.length && /\b(?:la|por) docena\b/.test(value) && !/\b(?:media|otra) docena\b/.test(value)) return 12;
  const match =
    matches[0] ??
    new RegExp("\\bx\\s*" + count + "$").exec(value) ??
    (code && new RegExp("(?:^| )" + count + " (?:del? )?" + words(code) + "(?: |$)").exec(value)) ??
    new RegExp("(?:^| )(?:mejor|quiero|necesito|llevo|serian|seria|dame|por|compro|llevo|son|seran) " + count + "$").exec(
      value,
    );
  if (!match) return;
  const n = Number(match[1]) || quantities[match[1]];
  return n * (match[2]?.startsWith("docena") ? 12 : 1);
}

export type ServiceTopic =
  | "shipping"
  | "location"
  | "hours"
  | "human"
  | "payment"
  | "order"
  | "returns"
  | "methods"
  | "receipt"
  | "contact"
  | "purchase"
  | "catalog"
  | "gift"
  | "discount"
  | "warranty";
function services(s: string) {
  const topics = new Set<ServiceTopic>();
  if (
    /\b(envios?|envian|envias|envia|enviar|mandan a|mandas a|llega a|delivery|entregas?|despachan|despachos?|flete|shalom|provincia|agencia|llevarlo a|llevarla a|enviarlo|enviarla|mandarlo|demora a|llegar a)\b/.test(
      s.replace(
        /\b(?:envias?|envian|enviar|envio)\s+(?:(?:una?|las?|los?)\s+)?(?:fotos?|imagenes?|videos?|comprobante|voucher|catalogo)\b/g,
        "",
      ),
    )
  )
    topics.add("shipping");
  if (
    /\b(direccion|ubicacion|donde quedan?|donde estan|donde (?:esta|se encuentra) ubicad[oa]|donde esta (?:la |su )?(?:tienda|local)|como llego|tienda fisica|mapa)\b/.test(
      s,
    )
  )
    topics.add("location");
  if (isStoreHoursQuestion(s) && !/\b(llega|llegan|demora|tarda)\b/.test(s)) topics.add("hours");
  if (/\bgarantias?\b/.test(s)) topics.add("warranty");
  if (/\b(boletas?|facturas?|facturacion)\b/.test(s)) topics.add("receipt");
  if (/\b(whatsapp|whatsap|wasap|wsp|wasat|numero de contacto|numero (?:me puedo|puedo) comunicar)\b/.test(s))
    topics.add("contact");
  if (
    /\b(proceso de compra|como (?:puedo )?(?:comprar|hago (?:mi |un )?pedido)|(?:deseo|quisiera|quiero) hacer (?:un )?pedido)\b/.test(
      s,
    )
  )
    topics.add("purchase");
  if (/\b(?:regalo|tecnologia|juguetes?) para (?:un[a]? )?nin[oa]s?\b/.test(s)) topics.add("gift");
  if (/\bcatalogos?\b/.test(s) && !/\b(no|sin)\b.*\bcatalogos?\b/.test(s) && !catalogFamilyKey(s) && !s.match(codePattern))
    topics.add("catalog");
  if (/\b(descuentos?|rebaja|negociable|mejor precio|sale (?:aun )?mas barato)\b/.test(s)) topics.add("discount");
  if (
    isHumanAssistanceRequest(s) ||
    (/\b(asesor[a]?|persona|humano|vendedor[a]?)\b/.test(s) &&
      /\b(pasame|pasenme|derivame|hablar|atienda|contactar)\b/.test(s) &&
      !/\bno (?:quiero|deseo|necesito)\b/.test(s))
  )
    topics.add("human");
  if (
    /\b(pague|pagado|pago realizado|comprobante|voucher|yapee|yapie|plinee|plinie|transferi|deposite|ya pagamos|(?:hice|realice) (?:el|mi) pago|confirmar? (?:mi |el )?pago)\b/.test(
      s,
    )
  )
    topics.add("payment");
  else if (/\b(pagos?|pagar|yape|plin|transferencia|deposito|contraentrega|tarjetas?)\b/.test(s)) topics.add("methods");
  if (
    /\b(mi pedido|estado del pedido|seguimiento|cancelar|anular|rastreo|numero de pedido|confirmar? (?:el )?pedido)\b/.test(s)
  )
    topics.add("order");
  if (
    /\b(reclamo|devolucion|reembolso|estafa|falla|defectuoso|danado|no funciona|no enciende|no prende|me (?:lo |la )?cambien|solicitar (?:el |un )?cambio)\b/.test(
      s,
    )
  )
    topics.add("returns");
  return topics;
}

type Line = { code?: string; query: string; quantity?: number; fullDetails?: boolean };
export type Requests = {
  lines: Line[];
  topics: ServiceTopic[];
  details: { question: string; code?: string }[];
  bulk: boolean;
  quantityUnclear: boolean;
  other: boolean;
  summary: boolean;
  shippingTime: boolean;
  shippingCost: boolean;
};

function segments(text: string) {
  // Keep "3 o 6 unidades" and product names intact. Split adjacent codes
  // even when the buyer typed no question marks.
  // Protect alternatives, but separate "3 unidades de A y 2 unidades de B".
  return text
    // A greeting before a comma is not a product line. Keep actual BS-... model codes intact.
    .replace(/^\s*(?:hola\s+)?bs\.?\s+(?:d[ií]as|tardes|noches)\b[\s,.:!]*/i, "")
    .replace(/\b(\w+)\s+y\s+(?=calefactor\b|control remoto\b|mando a distancia\b)/gi, "$1 con ")
    .replace(
      /\b(\d+|dos|tres|cuatro|cinco|seis)\s+y\s+(?=(?:\d+|dos|tres|cuatro|cinco|seis) (?:unidades|uds?|unds?|piezas)\b)/gi,
      "$1 o ",
    )
    .split(/(?:[?¿!;\n]+|[.,](?!\d)|\s+(?:y |e )?(?:adem[aá]s|tambi[eé]n)\s+|\s+y\s+)/i)
    .flatMap((part) => {
      const codes = [...part.matchAll(codePattern)];
      if (codes.length < 2) return [part.trim()];
      const starts = codes.map((m, i) =>
        i ? part.slice(0, m.index).replace(/\s+\d+\s*(?:unidades |del |de )?$/i, "").length : 0,
      );
      return starts.map((pos, i) => part.slice(pos, starts[i + 1]).trim());
    })
    .filter(Boolean);
}

function productPhrase(part: string) {
  return part
    .replace(/^(?:qu[eé]|cu[aá]les) (?:son )?(?:los )?modelos (?:de )?(.+?) (?:manejan|venden|tienen|hay)$/i, "$1")
    .replace(/^(?:deseo|quisiera|quiero) saber (?:el |los )?/i, "")
    .replace(/^celular(?:es)?(?: de qu[eé] precio tiene[n]?)?$/i, "smartphones")
    .replace(/^(?:(?:h?ola|buenas(?: tardes| noches)?|buenos d[ií]as|buen d[ií]a)\s+)+/i, "")
    .replace(
      /^(?:disculp[ae] )?(?:(?:he visto|vi) (?:que|q) |(?:quer[ií]a |quisiera )?consult(?:o|ar) (?:sobre|por) |(?:me )?puede[n]? (?:mostrarme|mostrar|enseñarme) |info(?:rmaci[oó]n)? (?:sobre|de) )/i,
      "",
    )
    .replace(
      /^(?:quisiera |deseo |tendr[aá]n |(?:sus )?(?:modelitos|modelos|marcas) de (?:sus )?|(?:el |la )?cat[aá]logo de )/i,
      "",
    )
    .replace(/^(?:cu[aá]nto (?:me )?(?:sale|cuesta|es|por) )?(?:la |una |por )?docena (?:de |del )?/i, "")
    .replace(/^(?:a |el |la )?q?precios?(?: por ?favor| porfa)?$/i, "")
    .replace(/\s+de (?:qu[eé] )?precio (?:tiene|tienen)$/i, "")
    .replace(/^(?:(?:quisiera|deseo|quiero) saber |me (?:puedes|puede|pueden) (?:decir|indicar|dar) )(?:el |si )?/i, "")
    .replace(
      /^(?:y |de |del )?(?:cu[aá]nto (?:cuestan?|est[aá]n?|salen?|valen?)|(?:qu[eé] |cu[aá]l es el )?precios?(?: tiene)?|stock|hay stock|tienen stock|disponibilidad|hay|tienen|tiene|quiero|busco|necesito|cotizar|cot[ií]zame|me interesa|vende[n]?|dame)\b\s*(?:de[l]? |para |la |el )?/i,
      "",
    )
    .replace(new RegExp("^" + count + "\\s*" + units + "\\s*(?:de[l]? )?", "i"), "")
    .replace(/^(?:los|las|el|la|una?|unos|unas|de|del|para)\s+/i, "")
    .trim();
}

export function requests(context: Context, config: Policy): Requests | undefined {
  const history = config.history ? context.recentMessages.slice(-config.history) : [];
  const pending =
    context.pending ?? history.slice(history.findLastIndex((t) => t.role === "assistant") + 1).map((t) => t.text);
  const all = [...(config.history ? pending : []), context.message];
  const latest = words(context.message);
  const summary = /\b(hacer (?:el )?pedido|resumen(?: del pedido)?|quiero pedir|hacer una cotizacion)\b/.test(latest);
  const messages = summary ? [...history.filter((m) => m.role === "user").map((m) => m.text), context.message] : all;
  const topics = new Set<ServiceTopic>();
  const lines: Line[] = [];
  const details: Requests["details"] = [];
  let bulk = false,
    stock = false,
    price = false,
    quantityUnclear = false;
  let shippingTime = false,
    shippingCost = false;
  let active: Line | undefined;
  let loose: number | undefined;
  let clauses = 0;
  const unknown: string[] = [];
  for (const original of messages) {
    // A storefront title may include "y", periods and several model tokens.
    // Keep the entire title for a strict catalog lookup, then parse any follow-up.
    const title =
      /^(?:dame |quiero |necesito |mu[eé]strame )?(?:todas? las? )?(?:especificaciones|ficha t[eé]cnica|detalles)(?: y detalles)?(?: de este producto| del producto)?\s*:\s*([^?¿!\n]+?)(?:\.\s*(?=[¿?¡!\n]|$)|(?=[?¿!\n]|$))/i.exec(
        original.trim(),
      );
    if (title) {
      active = { query: title[1].trim(), fullDetails: true };
      lines.push(active);
      clauses++;
    }
    for (const part of segments(title ? original.trim().slice(title[0].length) : original)) {
      const s = words(part);
      const replace = correction.test(s);
      if (reset.test(s)) {
        lines.length = 0;
        active = undefined;
        loose = undefined;
        topics.clear();
        shippingTime = shippingCost = false;
        details.length = 0;
        price = stock = bulk = quantityUnclear = false;
        unknown.length = clauses = 0;
      }
      if (
        !s ||
        /^(?:hol[as]+|holi|holis|vengo de(?:l)? (?:tik ?tok|facebook|instagram|la web)|vi (?:su |tu |el )?(?:video|publicacion|anuncio|publicidad)(?: en (?:tik ?tok|facebook|instagram))?)$/.test(
          s,
        ) ||
        /^(?:h?ola|(?:h?ola )?(?:buen dia|buenos dias|buenas(?: tardes| noches)?)|gracias|ok|por favor|porfa|si|no|perdon|mejor|listo|hoy|a la fecha de hoy|me pueden responder)$/.test(
          s,
        )
      )
        continue;
      clauses++;
      if (active && /^(?:que |cuales )?(?:modelos|opciones) (?:tienen|hay|venden|manejan)$/.test(s)) {
        stock = true;
        continue;
      }
      const found = services(s);
      for (const k of found) topics.add(k);
      const time = /\b(demora|tarda|cuando llega|en cuantos dias|cuanto tiempo|plazo de entrega|para cuando)\b/.test(s);
      if (time && (found.has("shipping") || topics.has("shipping") || /\b(llega|entrega|envio)\b/.test(s))) {
        topics.add("shipping");
        found.add("shipping");
        shippingTime = true;
      }
      if (found.has("shipping") && /\b(cuanto cuesta|precio|costo|cuanto sale|gratis|tarifa|flete)\b/.test(s))
        shippingCost = true;
      const code = part.match(codePattern)?.[0]?.toUpperCase();
      const phrase = productPhrase(part);
      const name = words(phrase);
      const family = catalogFamilyKey(name);
      const prefixed = !code && family && new RegExp("^" + count + " (?=[a-z])").exec(name);
      const qty =
        requestedQuantity(part, code) ??
        (prefixed ? Number(prefixed[1]) || quantities[prefixed[1]] : undefined) ??
        (active && !code && /^\d{1,4}$/.test(s) && Number(s) > 0 ? Number(s) : undefined);
      const spec = technical.test(s) && !found.has("warranty") && !found.has("returns");
      const hasPrice =
        pricing.test(s) && (!found.size || !!code || !!qty || /precio (?:del? |por )?(?:producto|modelo)/.test(s));
      const hasStock = available.test(s) || (/\b(?:hay|tienen|tiene)\b/.test(s) && !!code);
      if (hasPrice) price = true;
      if (hasStock) stock = true;
      if (wholesale.test(s)) bulk = true;
      if (spec && !details.some((d) => d.question === part && d.code === code)) details.push({ question: part, code });
      if (!qty && /\b(?:\d+|dos|tres|cuatro|cinco|seis)\s*(?:unidades|unds?|uds?|piezas|docenas?)\b/.test(s))
        quantityUnclear = true;
      if (replace && qty) quantityUnclear = false;
      const named =
        !code &&
        !found.size &&
        !spec &&
        (!wholesale.test(s) || !!family) &&
        !!name &&
        !/^(?:hay|si|ese|eso|este|esta|ese modelo|tienes|disponible|tienen|cuanto|cuantos quedan|cuanto es|cuanto por|precio|costo|stock|por favor|porfa|por|seria|quiero hacer el pedido|hacer el pedido|resumen|total|x ?\d+|\d+)$/.test(
          name,
        ) &&
        !/^(?:mejor|perdon|corrijo|ahora|para |por |hasta |sin |de color |que |como |cuando |donde |cuanto |puedo |quiero saber)/.test(
          name,
        ) &&
        !/^\d+ (?:soles|kg|cm|m|pulgadas)/.test(name) &&
        (hasPrice ||
          hasStock ||
          /^(?:quiero|tienen|tiene|busco|necesito|hay|me interesa|venden|cotiza|dame)\b/.test(s) ||
          (family && !/^(?:para |de |del |con |sin )/.test(s)) ||
          (!qty && !active && !/^(?:y |se |es |no |lo |la |me |ya )/.test(s)));
      // A dictated code often follows the name as a separate clause.
      if (active && code && !active.code && /^(?:el )?(?:codigo|modelo|referencia)\b/.test(s)) {
        active.code = code;
        active.query = code;
      }
      if (replace && code && active && !lines.some((line) => line.code === code)) {
        loose = active.quantity;
        lines.splice(lines.indexOf(active), 1);
        active = undefined;
      }
      if ((code && (!found.has("payment") || hasPrice || hasStock || spec)) || named) {
        const query = code ?? (prefixed ? phrase.replace(/^\S+\s+/, "") : phrase);
        const generic = /^(?:tvs?|televisores?|televisor|parlantes?|celulares?|ventiladores?|ventilador)$/;
        const existing = lines.find((l) =>
          code
            ? l.code === code
            : words(l.query) === words(query) ||
              (!l.code &&
                family &&
                family === catalogFamilyKey(words(l.query)) &&
                generic.test(name) &&
                generic.test(words(l.query))),
        );
        active = existing ?? { code, query };
        if (!existing) lines.push(active);
        if (loose) {
          active.quantity = loose;
          loose = undefined;
        }
      } else if (!qty && !found.size && !hasPrice && !hasStock && !spec && !wholesale.test(s) && !summary) unknown.push(part);
      if (qty) {
        if (active) active.quantity = qty;
        else loose = qty;
      }
    }
  }
  // A defect report describes a purchase, not a request for another quote.
  if (topics.has("returns") && !price && !stock && !loose && !bulk) {
    lines.length = details.length = 0;
  }
  const catalogRequested = topics.has("catalog");
  if (catalogRequested && lines.some((l) => catalogFamilyKey(words(l.query)) === "speaker")) {
    const general = lines.find((l) => !l.quantity && /^equipos? de sonido$/.test(words(l.query)));
    if (general && lines.length > 1) lines.splice(lines.indexOf(general), 1);
  }
  if (catalogRequested && (lines.length || topics.has("gift"))) topics.delete("catalog");
  const product = price || stock || bulk || !!loose || quantityUnclear || details.length > 0;
  const recent = history.slice(0, history.length - pending.length).at(-1);
  // A short reply to our identification question can close a pending quote.
  // Carry only one unambiguous quantity or price tier, never a past amount.
  if (
    recent?.role === "assistant" &&
    /\b(?:etiqueta|codigo|captura|modelo|enlace)\b/.test(words(recent.text)) &&
    /[?¿]/.test(recent.text) &&
    !reset.test(latest) &&
    !correction.test(latest) &&
    (context.publications?.length ||
      context.productContextCode ||
      /^(?:(?:es|el|es el|codigo|modelo|del|de) )?[a-z]{1,6}[-_]?\d{2,6}[a-z]?\.?$/i.test(context.message.trim()))
  ) {
    const earlier = history.slice(0, history.length - pending.length - 1);
    const previous = earlier.slice(earlier.findLastIndex((t) => t.role === "assistant") + 1).map((t) => t.text);
    const quantities = new Set(previous.map((v) => requestedQuantity(v)).filter((v): v is number => v !== undefined));
    const old = words(previous.join(" "));
    if (
      !reset.test(old) &&
      !/\b(pague|pago|pedido|devolucion|reclamo|comprobante|voucher|reembolso)\b/.test(old) &&
      !previous.some((t) => t.match(codePattern)) &&
      quantities.size <= 1 &&
      lines.length <= 1
    ) {
      const amount = [...quantities][0];
      if (wholesale.test(old)) bulk = true;
      if (amount && !quantityUnclear) {
        if (lines[0]) lines[0].quantity ??= amount;
        else loose ??= amount;
      }
    }
  }
  const mentioned = recent?.role === "assistant" ? [...new Set(recent.text.match(codePattern))] : [];
  const reference = context.productContextCode ?? (mentioned.length === 1 ? mentioned[0] : undefined);
  if (!lines.length && product && reference && !reset.test(latest))
    lines.push({ code: reference, query: reference, quantity: loose });
  if (!lines.length && product) {
    const question = all
      .flatMap(segments)
      .filter((p) => !services(words(p)).size)
      .join(" ")
      .slice(-600);
    lines.push({ query: question, quantity: loose });
  }
  const quantity = lines.some((l) => l.quantity);
  const multiple = topics.size + Number(price || quantity || bulk) + Number(stock) + details.length > 1;
  const other = unknown.some((p) =>
    /^(?:que|como|cuando|puedo|cual|tiene|aceptan|sirve|cuanto|hacen|si son|son|es original)\b/.test(words(p)),
  );
  // Preserve the existing gallery, choice, correction and single-question paths.
  const needsPolicy =
    (bulk && lines.length === 1 && !!lines[0].code) ||
    lines.some((l) => l.fullDetails) ||
    topics.has("purchase") ||
    topics.has("contact") ||
    topics.has("gift") ||
    (topics.has("location") && /\bubicad[oa]s?\b/.test(latest)) ||
    (topics.size > 0 && messages.length > 1 && !services(latest).size) ||
    (catalogRequested && (messages.length > 1 || clauses > 1)) ||
    topics.has("order") ||
    topics.has("returns") ||
    topics.has("methods") ||
    topics.has("warranty") ||
    topics.has("receipt") ||
    topics.has("discount");
  const mixed = (other && (lines.length || topics.size)) || (topics.size && (lines.length || clauses > 1));
  const continued =
    messages.length > 1 &&
    lines.length &&
    ((product && clauses > 1) ||
      (catalogFamilyKey(words(lines[0].query)) &&
        !catalogFamilyKey(latest) &&
        !latest.match(codePattern) &&
        !/\b(foto|fotos|imagen|imagenes)\b/.test(latest)));
  if (
    !(
      multiple ||
      mixed ||
      continued ||
      needsPolicy ||
      shippingTime ||
      shippingCost ||
      lines.length > 1 ||
      quantity ||
      quantityUnclear ||
      summary
    )
  )
    return;
  return { lines, topics: [...topics], details, bulk, quantityUnclear, other, summary, shippingTime, shippingCost };
}
