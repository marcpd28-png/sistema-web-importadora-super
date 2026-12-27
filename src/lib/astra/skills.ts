import type { AssistantProductRecord } from "../shop-assistant";
import type { ShopAssistantProductCard, ShopAssistantReply, ShopAssistantRequest } from "../shop-assistant-types";
import { isBlockedPublicProductCode } from "../public-product-blocklist";
import { getUnitTier } from "../pricing";
import { isStoreHoursQuestion } from "../store-hours";
import { wholesaleInquiry, wholesaleRule } from "../wholesale-policy";
import { formatCurrency } from "../utils";

export const ASTRA_SKILLS = ["productos", "precios", "stock", "ventas", "atencion"] as const;
type AstraSkill = typeof ASTRA_SKILLS[number];

export type AstraCatalog = {
  getCurrency: () => Promise<string>;
  findExactProducts: (code: string, message: string) => Promise<AssistantProductRecord[]>;
  searchProducts: (query: string, message: string) => Promise<AssistantProductRecord[]>;
  relatedProducts: (product: AssistantProductRecord, message: string) => Promise<AssistantProductRecord[]>;
  toCard: (product: AssistantProductRecord, currency: string) => ShopAssistantProductCard;
};

type Options = {
  catalog: AstraCatalog;
  advisorUrl: string;
  informationReply: (message: string, firstTurn?: boolean) => string;
};

const normalized = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const plain = (text: string) => normalized(text).replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
const money = (price: number, currency: string) => formatCurrency(price, currency);
const validPrice = (price: unknown) => price != null && Number.isFinite(Number(price)) && Number(price) > 0;
const publicProduct = (p: AssistantProductRecord) => p.isVisible === true && !isBlockedPublicProductCode(p.code);
const validStock = (p: AssistantProductRecord) => Number.isSafeInteger(p.stockUnits) && p.stockUnits >= 0;
const available = (p: AssistantProductRecord) => publicProduct(p) && validStock(p) && p.stockUnits > 0 && validPrice(p.unitPrice);
const hasWholesale = (p: AssistantProductRecord) => validPrice(p.wholesalePrice) && Number.isSafeInteger(p.wholesaleMinQty) && p.wholesaleMinQty > 0;
const formalQuote = /\b(?:cotizacion(?:es)?|cotizar|cotizame|cotiza|cotice|presupuesto formal|proforma)\b/;
const humanRequest = /\b(?:asesor[a]?|humano|reclamo|reclamar|reembolso|devolucion|devolver|estafa|denuncia|negociar|descuento(?: especial)?|comprobante|ya pague|he pagado|realice el pago|pago realizado|transferi|ya transferi)\b/;
const productPrice = /\b(?:precios?|costos?|cuanto|cuesta[n]?|vale[n]?|mayorista[s]?|por mayor|por unidad|por cajon|por caja)\b/;
const productStock = /\b(?:stock|disponibilidad|disponible[s]?|queda[n]?|tienes|tienen|hay)\b/;
const alternatives = /\b(?:similar(?:es)?|parecido[s]?|alternativa[s]?|otro[s]?|otra[s]?|mas barato[s]?|mas economico[s]?)\b/;
const sale = /\b(?:recomienda(?:me|s)?|recomendacion(?:es)?|busco|quiero|comprar|compra|carrito|presupuesto|economico[s]?|barato[s]?|regalo|mejor|opciones|comparar)\b/;
const greeting = /^(?:(?:hola|ola|saludos|buen dia|buenos dias|buenas tardes|buenas noches|buenas)(?: (?:astra|rocky|amig[oa]))?\s*)+$/;
const courtesy = /^(?:gracias|muchas gracias|ok|okay|listo|perfecto|de acuerdo)$/;
const visualCategoryRequest = /\b(?:catalogo|catalogos|fotos?|imagenes?|modelos?)\b/;
const visualCategoryAliases: Array<{ terms: string[]; href: string; query: string }> = [
  { terms: ["dron", "drones"], href: "/?collection=drones", query: "drones" },
  { terms: ["proyector", "proyectores"], href: "/?collection=proyectores", query: "proyectores" },
  { terms: ["consola", "consolas"], href: "/?collection=consolas", query: "consolas" },
];

function requestedQuantity(message: string) {
  const text = normalized(message);
  const count = /(?<![\w.,+-])([+-]?\d+(?:[.,]\d+)?)\s*(unidades?|unds?|piezas?|cajas?|cajon(?:es)?)\b/g;
  const matches = [...text.matchAll(count)];
  const box = matches.some(match => /caja|cajon/.test(match[2])) || /\b(?:por caja|por cajon|precio (?:de|del) (?:la )?(?:caja|cajon))\b/.test(text);
  const relative = text.match(/^(?:(?:quiero|serian|necesito|son|deseo)\s+)?([+-]?\d+(?:[.,]\d+)?)\s*[?.!]*$/);
  const leading = text.match(/\b(?:quiero|necesito|deseo|para|compro)\s+([+-]?\d+(?:[.,]\d+)?)(?=\s|[?!]|$)/);
  const following = leading ? text.slice((leading.index ?? 0) + leading[0].length).trim() : "";
  const value = matches[0]?.[1] ?? relative?.[1] ?? (leading && !/^(?:pulgadas?|gb|tb|mah|cm|mm|kg|hz|soles?)\b/i.test(following) ? leading[1] : undefined);
  const varied = matches.length > 1 && matches.some(match => match[1] !== matches[0][1] || /caja|cajon/.test(match[2]) !== /caja|cajon/.test(matches[0][2]));
  const quantity = value === undefined ? null : Number(value.replace(",", "."));
  return { quantity, box, invalid: varied || quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) };
}

function budgetOf(message: string) {
  const amount = normalized(message).match(/\b(?:hasta|menos de|presupuesto(?: de)?|maximo)\s*(?:s\s*\/\s*|pen\s*)?(\d+(?:[.,]\d{1,2})?)(?:\s*soles?)?\b/);
  const value = amount ? Number(amount[1].replace(",", ".")) : null;
  return value && Number.isFinite(value) && value > 0 ? value : null;
}

function identityCodes(message: string) {
  const text = normalized(message);
  const explicit = [...text.matchAll(/\b(?:codigo|sku)\s*[:#-]?\s*([a-z0-9][a-z0-9-]{1,63})\b/g)].map(m => m[1]);
  const implicit = [...text.matchAll(/\b[a-z]{1,12}-?\d{1,12}[a-z0-9-]*\b/g)].map(m => m[0]);
  return { explicit: explicit.length > 0, codes: [...new Set([...explicit, ...implicit].map(code => code.toUpperCase()))] };
}

/** Remove commercial syntax, never a model's dimensions/capacities. */
function searchQuery(message: string) {
  return normalized(message)
    .replace(/\b(?:hasta|menos de|presupuesto(?: de)?|maximo)\s*(?:s\s*\/\s*|pen\s*)?\d+(?:[.,]\d{1,2})?(?:\s*soles?)?\b/g, " ")
    .replace(/(?<![\w.,+-])[+-]?\d+(?:[.,]\d+)?\s*(?:unidades?|unds?|piezas?|cajas?|cajon(?:es)?)\b/g, " ")
    .replace(/\b(?:quiero|necesito|deseo|para|compro)\s+\d+\s+(?!(?:pulgadas?|gb|tb|mah|cm|mm|kg|hz|soles?)\b)/g, " ")
    .replace(/\b(?:por mayor|al por mayor|por unidad|por caja|por cajon|precio de (?:la )?(?:caja|cajon)|al mayor|mayorista[s]?|mas barato[s]?|mas economico[s]?|cuanto cuesta[n]?|cuanto vale[n]?|cuanto esta[n]?|precio de|codigo|sku|me recomiendas|de ese|de este|mismo producto|buenos dias|buenas tardes|buenas noches|cuantas unidades|cuantos quedan)\b/g, " ")
    .replace(/\b(?:hola|ola|buenas|astra|rocky|y|a|el|la|los|las|un|una|unos|unas|de|del|para|por|me|algo|ese|este|esa|esta|busco|busca|tienes|tienen|hay|stock|queda[n]?|disponible[s]?|disponibilidad|precios?|costo[s]?|cuanto|cuesta[n]?|vale[n]?|quiero|necesito|deseo|comprar|compro|compra|carrito|recomienda(?:me|s)?|recomendacion(?:es)?|opcion(?:es)?|alternativa[s]?|similar(?:es)?|parecido[s]?|otro[s]?|otra[s]?|barato[s]?|economico[s]?|mejor|regalo|presupuesto|producto[s]?|unidad(?:es)?|promocion(?:es)?|oferta[s]?|porfavor|favor|gracias|dame|dime|muestra(?:me)?|ver|mas|son|serian)\b/g, " ")
    .replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
}

function cost(product: AssistantProductRecord, quantity: number, box: boolean) {
  if (!validPrice(product.unitPrice)) return null;
  if (box) {
    if (!validPrice(product.boxPrice) || !Number.isSafeInteger(product.unitsPerBox) || !product.unitsPerBox || product.unitsPerBox < 1) return null;
    const cents = Math.round(Number(product.boxPrice) * 100);
    return { amount: cents / 100, total: cents * quantity / 100, units: product.unitsPerBox * quantity, label: "por caja" };
  }
  const tier = getUnitTier({ name: product.name, code: product.code, unitLabel: "unidad", unitPrice: Number(product.unitPrice), wholesalePrice: hasWholesale(product) ? Number(product.wholesalePrice) : null, wholesaleMinQty: product.wholesaleMinQty, boxPrice: null, unitsPerBox: product.unitsPerBox }, quantity);
  const cents = Math.round(tier.unitPrice * 100);
  return { amount: cents / 100, total: cents * quantity / 100, units: quantity, label: `${tier.tierLabel.toLowerCase()} por unidad` };
}

export function createAstraAssistant({ catalog, advisorUrl, informationReply }: Options) {
  const advisor = { label: "Hablar con un asesor", href: advisorUrl, accent: true };
  const reply = (text: string, skill: AstraSkill, extra: Partial<ShopAssistantReply> = {}): ShopAssistantReply => ({ text, quickActions: [advisor], ...extra, meta: { intent: `astra-${skill}`, usedOllama: false } });
  const handoff = () => reply("Un asesor puede ayudarte a confirmar tu consulta. Escríbenos por WhatsApp para continuar.", "atencion");
  const link = (p: AssistantProductRecord) => ({ label: `Ver ${p.code}`, href: `/producto/${encodeURIComponent(p.slug)}` });
  const card = (p: AssistantProductRecord, currency: string, quantity?: number) => catalog.toCard({ ...p, wholesalePrice: hasWholesale(p) ? p.wholesalePrice : null, recommendedQuantity: quantity }, currency);

  function single(p: AssistantProductRecord, currency: string, input: ReturnType<typeof requestedQuantity>, skill: AstraSkill, budget: number | null): ShopAssistantReply {
    const title = `${p.name} (${p.code})`;
    const context = { contextProductCode: p.code };
    if (!validStock(p)) return handoff();
    if (!p.stockUnits) return reply(`${title}: el inventario registrado indica que no hay stock disponible. Podemos ayudarte a encontrar una alternativa.`, "stock", context);
    const q = input.quantity ?? 1;
    if (!input.box && q > p.stockUnits) return reply(`${title}: figuran ${p.stockUnits} unidades disponibles, pero necesitas ${q}. No hay stock suficiente para esa cantidad. ¿Te ayudo a buscar una alternativa?`, "stock", context);
    const pricing = cost(p, q, input.box);
    if (skill === "stock" && !input.box && !pricing) return reply(`${title}: stock registrado de ${p.stockUnits} unidades. No tengo un precio confirmado. Se debe verificar al realizar el pedido.`, "stock", context);
    if (!pricing) return reply(`${title}: ${input.box ? "el precio o contenido de la caja no está disponible" : "no tengo un precio confirmado"}. Un asesor puede ayudarte.`, "precios", context);
    if (pricing.units > p.stockUnits) return reply(`${title}: figuran ${p.stockUnits} unidades disponibles, pero necesitas ${pricing.units}. No hay stock suficiente para esa cantidad. ¿Te ayudo a buscar una alternativa?`, "stock", context);
    const lines = [title];
    if (input.quantity !== null || input.box) {
      lines.push(`Precio ${pricing.label}: ${money(pricing.amount, currency)}. ${q} ${input.box ? q === 1 ? "caja" : "cajas" : q === 1 ? "unidad" : "unidades"}: ${money(pricing.total, currency)} en total.`);
      if (input.box) lines.push(`Cada caja contiene ${p.unitsPerBox} unidades.`);
    } else lines.push(`Precio unitario: ${money(Number(p.unitPrice), currency)}.`);
    if (!input.box && hasWholesale(p)) lines.push(`Precio mayorista: ${money(Number(p.wholesalePrice), currency)} desde ${p.wholesaleMinQty} unidades del mismo código.`);
    lines.push(`Stock registrado: ${p.stockUnits} unidades. Se confirma al realizar el pedido.`);
    if (budget !== null && pricing.total > budget) lines.push(`El importe supera tu presupuesto de ${money(budget, currency)}. Puedo ayudarte a buscar otra opción.`);
    if (skill === "ventas" && !input.box) lines.push("Puedes agregarlo al carrito desde la ficha del producto.");
    return reply(lines.join("\n"), skill, { ...context, ...(input.box ? {} : { products: [card(p, currency, input.quantity ?? undefined)] }), quickActions: [link(p), advisor] });
  }

  return async function answer(input: ShopAssistantRequest): Promise<ShopAssistantReply> {
    const message = input.message.trim();
    const text = plain(message);
    const firstTurn = !input.recentMessages?.some(m => m.role === "assistant");
    // No quote creation or changes to the existing quotation conversation.
    if (formalQuote.test(text)) return { text: informationReply(message, firstTurn), quickActions: [{ label: advisor.label, href: advisor.href }], meta: { intent: "general_information", usedOllama: false } };
    if (humanRequest.test(text)) return handoff();
    if (greeting.test(text) || !text) return reply("¡Hola! Soy tu asistente de Importaciones Super. ¿Qué producto buscas? Puedo ayudarte con precios, stock y opciones de compra.", "atencion");
    if (courtesy.test(text)) return reply("¡Con gusto! Si necesitas otro producto o ayuda con tu compra, estoy aquí.", "atencion");
    if (visualCategoryRequest.test(text)) {
      const category = visualCategoryAliases.find(item => item.terms.some(term => text.includes(term)));
      if (category) {
        const results = (await catalog.searchProducts(category.query, message)).filter(available).slice(0, 5);
        if (results.length) {
          const currency = await catalog.getCurrency();
          return reply("", "productos", {
            imageGallery: results.map(product => {
              const cardData = card(product, currency);
              return { id: cardData.id, imageUrl: cardData.imageUrl, outboundImageUrl: cardData.outboundImageUrl, imageAlt: cardData.imageAlt };
            }),
            contextCategorySlug: category.href.replace("/?collection=", ""),
            quickActions: [{ label: "Ver categoría completa", href: category.href }],
          });
        }
      }
    }
    if (wholesaleInquiry(message) === "minimum" || wholesaleInquiry(message) === "general" && !input.productContextCode) return reply(wholesaleRule, "precios");
    const service = isStoreHoursQuestion(text) || /\b(?:ubicacion|direccion|donde queda|donde estan|tienda fisica|como llego|horario|envio[s]?|delivery|entrega|shalom|pago[s]?|pagar|cuenta[s]?|deposito|banco|yape|plin|transferencia|catalogo[s]?|tienda virtual|pagina web|enlace)\b/.test(text);
    if (service) return reply(informationReply(message, false), "atencion");
    if (/^(?:como (?:puedo |se )?(?:comprar|hacer (?:un|mi) pedido)|como compro|como agrego al carrito|quiero hacer (?:un|mi) pedido)$/.test(text)) return reply("Busca el producto por nombre o código, selecciona la cantidad y agrégalo al carrito. Allí podrás revisar tu compra antes de continuar. ¿Qué producto necesitas?", "atencion");

    const request = requestedQuantity(message);
    if (request.invalid) return reply("Indícame una cantidad entera y positiva para un solo producto (máximo 10 000 por consulta).", "precios");
    const { codes, explicit } = identityCodes(message);
    if (codes.length > 1) return reply("Veo más de un posible código. Indícame cuál deseas consultar primero para no mezclar modelos ni precios.", "productos");
    const query = searchQuery(message);
    const followUp = !query || /^\d+$/.test(query);
    const code = codes[0] ?? (followUp ? input.productContextCode : undefined);
    const wantsAlternatives = alternatives.test(text);
    const wantsSale = wantsAlternatives || sale.test(text) || budgetOf(message) !== null;
    const skill: AstraSkill = productPrice.test(text) || request.box ? "precios" : productStock.test(text) ? "stock" : request.quantity !== null ? "precios" : wantsSale ? "ventas" : "productos";
    const budget = budgetOf(message);

    try {
      let results: AssistantProductRecord[] = [];
      if (code) {
        if (isBlockedPublicProductCode(code)) return handoff();
        const exact = (await catalog.findExactProducts(code, message)).filter(p => publicProduct(p) && p.code.toUpperCase() === code.toUpperCase());
        if (exact.length > 1) return reply("Hay más de una coincidencia para ese código. Un asesor puede verificar el modelo exacto.", "productos");
        if (exact.length === 1) {
          if (!wantsAlternatives) return single(exact[0], await catalog.getCurrency(), request, skill, budget);
          results = await catalog.relatedProducts(exact[0], message);
          results = results.filter(p => p.id !== exact[0].id && (exact[0].categoryId ? p.categoryId === exact[0].categoryId : exact[0].category && p.category === exact[0].category));
          if (/\bmas barato[s]?|mas economico[s]?\b/.test(text)) results = results.filter(p => Number(p.unitPrice) < Number(exact[0].unitPrice));
        } else if (explicit || followUp || query.toUpperCase() === code) return reply("No tengo una coincidencia pública verificable para ese código. ¿Puedes confirmar el código o enviarme el nombre del producto?", "productos");
        else if (query) results = await catalog.searchProducts(query, message);
      } else if (query && !/^\d+$/.test(query)) results = await catalog.searchProducts(query, message);
      else return reply("¿Qué producto buscas? Indícame su nombre, modelo o código.", "productos");
      const publicResults = [...new Map(results.filter(publicProduct).map(p => [p.id, p])).values()];
      if (!publicResults.length) return handoff();

      if (publicResults.length === 1 && !wantsAlternatives && budget === null) return single(publicResults[0], await catalog.getCurrency(), request, skill, budget);
      if (!wantsSale && (skill === "precios" || skill === "stock")) {
        return reply(`¿Cuál de estos modelos buscas?\n${publicResults.slice(0, 4).map(p => `${p.name} (${p.code})`).join("\n")}\nConfírmame el código para consultar sus datos.`, "productos", { searchClarification: publicResults.slice(0, 4).map(p => ({ code: p.code, name: p.name })) });
      }
      const quantity = request.quantity ?? 1;
      const valid = publicResults.filter(available).map(p => ({ p, price: cost(p, quantity, request.box) })).filter(item => item.price && item.price.units <= item.p.stockUnits && (budget === null || item.price.total <= budget));
      if (!valid.length) return reply("No hay opciones verificadas que cumplan la cantidad o el presupuesto indicado. Un asesor puede ayudarte a buscar alternativas.", "ventas");
      if (budget !== null || /\b(?:barato[s]?|economico[s]?)\b/.test(text)) valid.sort((a, b) => a.price!.total - b.price!.total);
      const currency = await catalog.getCurrency();
      const choices = valid.slice(0, 4);
      const list = choices.map(({ p, price }) => `${p.name} (${p.code}) — ${money(price!.amount, currency)} ${price!.label}, stock: ${p.stockUnits} unidades.${request.quantity !== null || request.box ? ` Total: ${money(price!.total, currency)}.` : ""}`);
      const intro = wantsSale ? "Estas opciones cumplen lo que buscas:" : "Encontré estos productos:";
      return reply(`${intro}\n${list.join("\n")}\nEl stock se confirma al realizar el pedido. ¿Cuál te interesa?`, wantsSale ? "ventas" : "productos", { ...(request.box ? {} : { products: choices.map(({ p }) => card(p, currency, request.quantity ?? undefined)) }), quickActions: [...choices.map(({ p }) => link(p)), advisor] });
    } catch {
      // Catalog errors never become guessed stock/prices or write operations.
      return handoff();
    }
  };
}
