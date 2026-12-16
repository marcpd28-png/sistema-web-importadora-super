import { normalizeProductQuery, productQueryTerms, productTermAlternatives } from "./catalog-query";
import { titleIdentifiesCatalogFamily } from "./catalog-product-family";
import type { ShopAssistantReply } from "./shop-assistant-types";

type ProductIdentity = { code: string; name: string; category: string | null; brand: string | null; stockUnits: number; isVisible?: boolean };
type Message = { role: "assistant" | "user"; text: string };
type ProductTypeGroup = { key: string; label: string; products: ProductIdentity[] };

// Language normalization, not a list of product families. The same rule works
// for screens, chargers, stands, tools, replacement parts, and future stock.
const TARGET_ALIASES: Record<string, string> = { auto: "carro", autos: "carro", carros: "carro", vehiculo: "carro", vehiculos: "carro", notebook: "laptop", notebooks: "laptop", laptops: "laptop", moviles: "celular", movil: "celular", telefonos: "celular", telefono: "celular", vigilancia: "seguridad" };
const NON_IDENTITY = new Set("ese esa esos esas esto eso este esta estos estas mismo misma mismos mismas foto imagen mostraste mostrado mostraron anterior anteriormente tipo tipos modelo modelos codigo cod necesito precio presio presios cuesta cuanto mayor mayorista barato barata baratos baratas economico economica unidades unidad pieza piezas und uds similar similares parecido parecidos parecida parecidas alternativa alternativas".split(" "));
const VARIANT_WORDS = new Set("negro negra blanco blanca rojo roja azul verde amarillo amarilla rosado rosada color colores pulgadas pulgada cm mm metros metro w watts gb mah hz unidades unidad pack modelo cod codigo nuevo nueva premium pro max mini grande pequeno pequena portatil inalambrico inalambrica bluetooth wifi recargable inteligente sq".split(" "));

function terms(value: string) {
  return productQueryTerms(value).filter(t => !NON_IDENTITY.has(t));
}
function sameTerm(a: string, b: string) {
  return (TARGET_ALIASES[a] ?? a) === (TARGET_ALIASES[b] ?? b)
    || productTermAlternatives(a).some(word => productTermAlternatives(b).includes(word));
}
function includesTerms(whole: string[], part: string[]) {
  return part.every(t => whole.some(w => sameTerm(t, w)));
}
function cleanName(product: ProductIdentity) {
  const brand = new Set(productQueryTerms(product.brand ?? ""));
  const code = new Set(productQueryTerms(product.code));
  return normalizeProductQuery(product.name).split(" ").filter(t => !brand.has(t) && !code.has(t) && t !== "sq").join(" ");
}

function productHead(product: ProductIdentity) {
  return terms(cleanName(product)).find(t => !VARIANT_WORDS.has(t) && !/\d/.test(t)) ?? "producto";
}

function purpose(value: string) {
  const target = value.match(/\bpara\s+(?:el\s+|la\s+|los\s+|las\s+)?([a-z]+)(?:\s+([a-z]+))?/)
    ?? value.match(/\bde\s+(?:el\s+|la\s+|los\s+|las\s+)?([a-z]+)(?:\s+([a-z]+))?/);
  if (!target || /^(uso|usar|todo|toda|todos|todas|cualquier|una|uno|dos|tres|mayor|venta|alta|baja|alto|bajo|carga|cargando|color|colores|potencia|exterior|exteriores|interior|interiores)$/.test(target[1])
    || (target[1].length < 3 && target[1] !== "tv") || !productQueryTerms(target[1]).length || VARIANT_WORDS.has(target[1])) return null;
  // Keep compound names intact instead of offering an incomplete "para smart".
  const words = target[1] === "smart" && target[2] ? [target[1], target[2]] : [target[1]];
  return { key: words.map(t => TARGET_ALIASES[t] ?? productTermAlternatives(t)[0]).join(" "), label: `${target[0].startsWith("de ") ? "de" : "para"} ${words.join(" ")}` };
}

/** Group by catalog usage/compatibility before ranking or truncating cards.
 * Sizes, colors, prices, and model numbers never create a separate use. */
export function groupProductTypes(products: ProductIdentity[]): ProductTypeGroup[] {
  const groups = new Map<string, ProductTypeGroup>();
  for (const product of products) {
    if (product.isVisible === false || product.stockUnits <= 0) continue;
    const name = cleanName(product);
    const category = normalizeProductQuery(product.category ?? "");
    const usage = purpose(name) ?? purpose(category);
    // If no category or purpose exists, use the product noun from the name.
    // Unlike grouping entire titles, this does not split every model/color.
    const head = productHead(product);
    const key = usage ? `use:${usage.key}` : `category:${category || head}`;
    const label = usage?.label ?? (product.category?.trim().toLocaleLowerCase() || head);
    const group = groups.get(key) ?? { key, label, products: [] };
    group.products.push(product);
    groups.set(key, group);
  }
  // A category-less/implicit target may still describe the same use as an
  // explicit "para …" title. Merge only when its identity verifies that use.
  for (const [key, group] of [...groups]) {
    if (!key.startsWith("category:")) continue;
    const compatible = [...groups.values()].filter(other => other.key.startsWith("use:")
      && group.products.every(p => !sameTerm(productHead(p), terms(other.key.slice(4))[0] ?? "")
        && includesTerms(terms(`${p.name} ${p.category ?? ""}`), terms(other.key.slice(4)))));
    if (compatible.length === 1) { compatible[0].products.push(...group.products); groups.delete(key); }
  }
  return [...groups.values()];
}

/** Catalog categories can be broader than the customer's stated use (a
 * helmet camera may be filed under auto accessories). Honor an explicit
 * matching use before asking or recommending unrelated category matches. */
export function narrowProductsToKnownUse<T extends ProductIdentity>(query: string, products: T[]): T[] {
  const queryTerms = terms(query);
  if (!queryTerms.length) return products;
  // "Tripod for camera" is not a type of camera; the same distinction
  // applies to accessories for any requested product family.
  const groups = groupProductTypes(products).filter(g => !g.key.startsWith("use:")
    || !includesTerms([queryTerms[0]], terms(g.key.slice(4))));
  const eligibleCodes = new Set(groups.flatMap(g => g.products.map(p => p.code)));
  const eligible = products.filter(p => eligibleCodes.has(p.code));
  if (queryTerms.length < 2) return eligible;
  const explicit = groups.filter(g => g.key.startsWith("use:") && includesTerms(queryTerms.slice(1), terms(g.key.slice(4))));
  if (explicit.length !== 1) return eligible;
  const codes = new Set(explicit[0].products.map(p => p.code));
  return products.filter(p => codes.has(p.code));
}

export function buildProductTypeClarification(query: string, products: ProductIdentity[], browsingCatalog = false): ShopAssistantReply | null {
  const groups = groupProductTypes(narrowProductsToKnownUse(query, products));
  if (groups.length < 2) return null;
  const queryTerms = terms(query).filter(t => !/^\d+$/.test(t));
  if (!queryTerms.length) return null;
  // The ERP uses two synonymous shelves for headphones. A material or
  // noise-cancellation feature is not a competing compatibility target.
  if (queryTerms.some(term => sameTerm(term, "audifono")) &&
      groups.every(group => group.products.every(product =>
        sameTerm(normalizeProductQuery(product.category ?? ""), "audifono")) &&
        (group.key.startsWith("category:") || group.label.startsWith("de ") || group.label === "para chat"))) {
    return null;
  }
  // The same product family can appear on several store shelves. On an
  // explicit catalogue request, offer the whole family if every title
  // identifies it and the products specify no competing uses.
  if (browsingCatalog && groups.every(group => group.key.startsWith("category:")
    && group.products.every(product => includesTerms(terms(cleanName(product)), queryTerms)
      || (queryTerms.length === 1 && titleIdentifiesCatalogFamily(product.name, queryTerms[0]))))) return null;
  // Three choices at most. For larger catalogs ask by use without presenting
  // a truncated list as though those were all the possible types.
  const relevance = (group: ProductTypeGroup) => {
    const primary = group.products.some(p => includesTerms(terms(cleanName(p).split(/\bcon\b/)[0]), queryTerms));
    return (group.key.startsWith("use:") ? 200 : 0) + (primary ? 100 : 0) + Math.min(group.products.length, 10);
  };
  const options = groups.sort((a, b) => relevance(b) - relevance(a)).slice(0, 3);
  const labels = options.map(g => g.label);
  const join = labels.length === 2 ? labels.join(" o ") : `${labels.slice(0, -1).join(", ")} o ${labels.at(-1)}`;
  const subject = queryTerms.join(" ").slice(0, 100);
  return {
    text: `¿Qué tipo de ${subject} buscas: ${groups.length > 3 ? "por ejemplo, " : ""}${join}?`,
    contextProductCode: null,
    searchClarification: options.map(g => ({ code: g.products[0].code, name: g.label })),
    meta: { intent: "product_type_clarification", usedOllama: false },
  };
}

function clarificationQuery(text: string) {
  return text.match(/¿Qué tipo de ([^?\n:]{1,100}) buscas:/i)?.[1] ?? null;
}

export function hasPendingProductTypeClarification(history: Message[] = []) {
  const last = history.at(-1);
  return last?.role === "assistant" && Boolean(clarificationQuery(last.text));
}

function isServiceTurn(message: string) {
  return /\b(asesor|asesora|humano|reclamo|garantia|pago|pagar|yape|plin|horario|direccion)\b/.test(normalizeProductQuery(message));
}

/** Rebuild the narrowed search from the transcript, including a short answer
 * to our own question. Never combine an unrelated new product with old terms. */
export function resolveProductSearchContext(message: string, history: Message[] = []): string | null {
  if (isServiceTurn(message)) return null;
  let query = "";
  let pending: string | null = null;
  for (const turn of history.slice(-12)) {
    if (turn.role === "assistant") { pending = clarificationQuery(turn.text); continue; }
    if (isServiceTurn(turn.text)) continue;
    const next = terms(turn.text);
    if (!next.length) continue;
    if (pending && isRefinement(turn.text, pending)) {
      query = [...new Set([...terms(pending), ...next])].join(" ");
    } else if (!includesTerms(terms(query), next)) {
      query = next.join(" ");
    }
    pending = null;
  }
  const current = terms(message);
  if (pending && isRefinement(message, pending)) {
    return [...new Set([...terms(pending), ...current])].join(" ");
  }
  if (!query || /\b(tambien|ademas|ahora|cambio|cambiar|otra cosa|otro tipo|otra clase|diferente)\b/.test(normalizeProductQuery(message))) return null;
  if (!current.length || includesTerms(terms(query), current)) return query;
  // After choosing the use, a size/compatibility refinement still belongs
  // to that search; it must not reopen the original broad product family.
  if (/^(?:la |el |las |los )?(?:de |para )/.test(normalizeProductQuery(message))) {
    return [...new Set([...terms(query), ...current])].join(" ");
  }
  return null;
}

function isRefinement(message: string, query: string) {
  const text = normalizeProductQuery(message);
  if (/\b(tambien|ademas|ahora|otro producto|otra cosa)\b/.test(text) || isServiceTurn(message)) return false;
  const current = terms(message);
  if (!current.length) return false;
  return /^(?:la |el |las |los )?(?:de |para )/.test(text)
    || includesTerms(current, terms(query))
    || (current.length <= 2 && !/\b(busco|necesito|quiero|precio|cuanto|costo)\b/.test(text));
}

export function productContextMatchesMessage(message: string, product: ProductIdentity) {
  const text = normalizeProductQuery(message);
  if (/^(?:no\b|otro\b|otra\b)|\b(tambien|ademas|ahora|otra cosa)\b/.test(text)) return false;
  const current = terms(message).filter(t => !/^\d+$/.test(t));
  return current.length === 0 || includesTerms(terms(`${product.name} ${product.category ?? ""} ${product.brand ?? ""}`), current);
}
