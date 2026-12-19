import { z } from "zod";
import { normalizeProductQuery, productTermAlternatives } from "./catalog-query";
import { isSaleableProduct } from "./product-availability";
import { getPublicProductName } from "./product-name";
import { getEffectivePrice, mapAssistantProduct, type AssistantProductRecord } from "./shop-assistant";
import type { ShopAssistantReply } from "./shop-assistant-types";
import type { Turn } from "./web-assistant-intent";
import { formatCurrency } from "./utils";

const option = z.object({ code: z.string().min(1).max(64), name: z.string().max(500) });
const state = z.object({
  options: z.array(option).max(12),
  selected: z.string().nullable(),
  quantity: z.number().int().positive().nullable(),
});
export type WebState = z.infer<typeof state>;
export type StoredTurn = { userMessage: string; finalReply: string | null; replyPayload: unknown };
export const emptyState = (): WebState => ({ options: [], selected: null, quantity: null });

export function rememberReply(previous: WebState, reply: ShopAssistantReply): WebState {
  if (reply.meta?.intent === "web-suggestion" && reply.searchClarification?.length) {
    const options = reply.searchClarification;
    return { options, selected: options.length === 1 ? options[0].code : null, quantity: null };
  }
  if (reply.meta?.intent === "stock-limit" && reply.contextProductCode) {
    return { ...previous, selected: reply.contextProductCode, quantity: null };
  }
  const options = reply.products?.slice(0, 12).map(({ code, name }) => ({ code, name })) ?? [];
  if (options.length) {
    const selected = options.length === 1 ? options[0].code : null;
    const keepCarousel = selected && previous.options.some(p => p.code === selected);
    return {
      options: keepCarousel ? previous.options : options,
      selected,
      quantity: selected ? reply.products?.[0].recommendedQuantity ?? null : null,
    };
  }
  // A new product family or a failed new search must release the old selection.
  if (["product_type_clarification", "product-unavailable", "web-search-clarification", "catalog-link"].includes(reply.meta?.intent ?? "")) return emptyState();
  return previous;
}

export function restoreConversation(rows: StoredTurn[], fallback: Turn[], message: string) {
  let memory = emptyState();
  const history: Turn[] = [];
  for (const row of rows) {
    if (!row.finalReply) continue;
    history.push({ role: "user", text: row.userMessage }, { role: "assistant", text: row.finalReply.slice(0, 1600) });
    const parsed = z.object({
      webState: state.optional(), products: z.array(option).optional(), meta: z.object({ intent: z.string().nullish() }).optional(),
    }).safeParse(row.replyPayload);
    if (parsed.success) {
      const { webState, products, meta } = parsed.data;
      // Older replies sometimes cleared the selection on "¿cuánto me saldrían 3?".
      // Recover only an unambiguous quantity follow-up, never a new product search.
      if (memory.options.length && !products?.length && !webState?.options.length &&
          meta?.intent === "web-search-clarification" && quantityOnly(row.userMessage, memory) !== null) continue;
      if (webState) memory = webState;
      else if (products?.length) {
        const options = products.slice(0, 12);
        memory = { options, selected: options.length === 1 ? options[0].code : null, quantity: null };
      } else memory = rememberReply(memory, { text: row.finalReply, meta });
    }
  }
  // Older clients append the current input to recentMessages. Client history
  // is text only, never a source of SKU identity or price.
  const last = fallback.at(-1);
  const client = last?.role === "user" && last.text.trim() === message.trim() ? fallback.slice(0, -1) : fallback;
  return { memory, history: history.length ? history.slice(-24) : client.slice(-24) };
}

const ordinals = ["primer", "segund", "tercer", "cuart", "quint", "sext", "septim", "octav", "noven", "decim", "undecim", "duodecim"];
const units = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce"];
const numberOf = (word: string) => /^\d+$/.test(word) ? Number(word) : word === "una" ? 1 : units.indexOf(word);
const ordinalOf = (word: string) => ordinals.indexOf(word.replace(/[oa]$/, "")) + 1;
const quantityUnits = new Set("unidad unidades pieza piezas und unds ud uds unid unids u".split(" "));
const quantityVerbs = new Set((
  "sale salen saldra saldran saldria saldrian cuesta cuestan costaria costarian costara costaran " +
  "vale valen seria serian llevo llevara compro comprara quiero dame cotiza cotizame cotizar"
).split(" "));
const referenceWords = new Set((
  "a y en de del los las el la por para cual es que cuanto esta estan si puedes " +
  "precio precios costo valor stock disponible tienes hay mayorista mayor " +
  "quisiera ver muestrame opcion numero nro modelo imagen foto ese eso esa este " +
  "esto mismo misma anterior ultimo ultima penultimo penultima total x al como me quedo con interesa das ahi favor"
).split(" "));
const comparisonWords = new Set("y hay tienes quiero cual es muestrame busco dame me muestras das uno otro otra una el la algo algun modelo opcion mas un".split(" "));

export function parseReference(message: string, memory: WebState) {
  const text = normalizeProductQuery(message).replace(/\b(\d+)(?=unidades?\b|unidad\b|unids?\b|unds?\b|uds?\b|u\b)/g, "$1 ");
  if (!text || /\b\d+[.,]\d+\b/.test(message)) return null;
  const comparison = text.match(/^(.*)\b(?:barat[oa]|economic[oa]|baratit[oa]|comodo|de menor precio|de menos precio)(?: por favor)?$/);
  if (comparison && comparison[1].split(" ").filter(Boolean).every(w => comparisonWords.has(w))) {
    return { kind: "cheaper" as const, quantity: memory.quantity };
  }

  // Reject new product names, sizes and generations before treating a number
  // as a position or quantity. A bare number is a quantity only after selection.
  const words = text.split(" ");
  if (words.some(w => numberOf(w) < 0 && !ordinalOf(w) && !referenceWords.has(w) &&
    !quantityUnits.has(w) && !quantityVerbs.has(w))) return null;
  let position: number | null = null;
  let quantity: number | null = null;
  for (const [i, word] of words.entries()) {
    const ordinal = ordinalOf(word);
    const n = numberOf(word);
    const before = words[i - 1] ?? "";
    const after = words[i + 1] ?? "";
    const index = ordinal || (/^ultim[oa]$/.test(word) ? memory.options.length
      : /^penultim[oa]$/.test(word) ? memory.options.length - 1 : null);
    if (index !== null || (n >= 0 && (/^(?:opcion|numero|nro|modelo|foto|imagen|el|la)$/.test(before)
      || (words.length === 1 && !memory.selected)))) {
      if (position !== null) return { kind: "ambiguous" as const };
      position = index ?? n;
    } else if (n >= 0 && (words.length === 1 || /^(?:por|para|x|y|las|los)$/.test(before)
      || quantityVerbs.has(before) || quantityUnits.has(after))) {
      if (quantity !== null) return { kind: "ambiguous" as const };
      quantity = n;
    }
  }
  if (position === null && quantity === null && !/\b(?:precio|precios|costo|cuanto|vale|cuesta|sale|stock|disponible|mayor|mayorista|ese|esa|eso|este|esta|esto|foto|imagen|mismo|misma|anterior)\b/.test(text)) return null;
  return { kind: "reference" as const, position, quantity };
}

function quantityOnly(message: string, memory: WebState) {
  const ref = parseReference(message, memory);
  return ref?.kind === "reference" && ref.position === null ? ref.quantity : null;
}

// A clarification is a single pending question, not a default for future quotes.
export function pendingQuoteQuantity(last: StoredTurn | undefined, memory: WebState) {
  const intent = z.object({ meta: z.object({ intent: z.string() }) }).safeParse(last?.replyPayload);
  if (!last || !intent.success || intent.data.meta.intent !== "web-reference-clarification") return null;
  return quantityOnly(last.userMessage, memory);
}

export function clarifyOptions(memory: WebState): ShopAssistantReply {
  const count = memory.options.length;
  return {
    text: count > 1
      ? "¿Cuál de los " + count + " productos te interesa? Dime su posición en el carrusel (por ejemplo, «el segundo») o su código."
      : count === 1 ? "Solo te mostré " + getPublicProductName(memory.options[0].name) + ". ¿Te refieres a ese modelo o buscas otra opción?"
      : "¿Qué producto te interesa? Dime su nombre, uso o código para revisar el catálogo.",
    meta: { intent: "web-reference-clarification" },
  };
}

function targetUse(name: string) {
  return normalizeProductQuery(name).match(/\b(?:para|de) (?:el |la )?(\w+)/)?.[1];
}

// "Diseño carro" describes the shape, not suitability for a car.
export function filterDecorativeMatches(query: string, reply: ShopAssistantReply): ShopAssistantReply {
  const purpose = targetUse(query);
  if (!purpose || !reply.products?.length || reply.contextProductCode || /\b(diseno|forma)\b/.test(normalizeProductQuery(query))) return reply;
  const synonyms = productTermAlternatives(purpose);
  const products = reply.products.filter(p => {
    const shape = normalizeProductQuery(p.name).match(/\b(?:diseno|forma) (?:de )?(\w+)/)?.[1];
    return !shape || !synonyms.includes(shape) || synonyms.includes(targetUse(p.name) ?? "");
  });
  return products.length && products.length < reply.products.length ? { ...reply, products } : reply;
}

export function answerReference(
  memory: WebState, position: number | null, quantity: number | null, cheaper: boolean,
  records: AssistantProductRecord[], currency: string,
): ShopAssistantReply {
  const price = (p: AssistantProductRecord) => getEffectivePrice(p, quantity);
  const money = (amount: number) => formatCurrency(amount, currency);
  const code = position === null ? memory.selected : memory.options[position - 1]?.code;
  const current = records.find(p => p.code === code);
  let item = current;
  if (cheaper) {
    const purpose = current && targetUse(current.name);
    const alternatives = records.filter(p => isSaleableProduct(p) && p.stockUnits >= (quantity ?? 1) &&
      (!purpose || productTermAlternatives(purpose).includes(targetUse(p.name) ?? "")) &&
      (!current || !isSaleableProduct(current) || price(p) < price(current))).sort((a, b) => price(a) - price(b));
    if (!alternatives.length) return {
      text: "Entre las opciones mostradas no hay otra más económica con stock suficiente. Puedes pedirme otra categoría o un modelo diferente.",
      meta: { intent: "web-budget" },
    };
    item = alternatives[0];
  } else if (!code) return clarifyOptions(memory);
  if (!item || !isSaleableProduct(item)) return {
    text: "Esa opción ya no está disponible para venta. ¿Quieres revisar otra del carrusel?",
    meta: { intent: "web-out-of-stock" },
  };
  if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > item.stockUnits)) {
    return {
      text: "Para " + item.code + " hay " + item.stockUnits + " unidades disponibles. ¿Cuántas necesitas?",
      contextProductCode: item.code, meta: { intent: "stock-limit" },
    };
  }
  const name = getPublicProductName(item.name) + " (" + item.code + ")";
  const tier = Number(item.wholesalePrice) > 0 && item.wholesaleMinQty > 0;
  const note = tier ? " Desde " + item.wholesaleMinQty + " unidades, " + money(Number(item.wholesalePrice)) + " c/u." : "";
  const detail = quantity
    ? quantity + (quantity === 1 ? " unidad a " : " unidades a ") + money(price(item)) + " c/u" + (tier && quantity >= item.wholesaleMinQty ? " al por mayor" : "") +
      ". Total estimado de " + money(Math.round(price(item) * 100) * quantity / 100) + "." + (quantity < item.wholesaleMinQty ? note : "")
    : money(Number(item.unitPrice)) + " por unidad." + note + " " + (item.stockUnits === 1 ? "Queda 1 unidad." : "Hay " + item.stockUnits + " unidades disponibles.");
  return {
    text: (cheaper ? "De las opciones mostradas, la más económica es " : "") + name + ". " + detail,
    products: [mapAssistantProduct({ ...item, recommendedQuantity: quantity ?? undefined }, currency)],
    contextProductCode: item.code,
    meta: { intent: quantity ? "web-quote" : "product-detail" },
  };
}
