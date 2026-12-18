import { words, type Evidence, type Policy } from "./astra-policy";
import type { Context, Services } from "./astra-decision";
import { focusedAnswer, questionFocus } from "./astra-question";
import { getPublicProductName } from "./product-name";
import type { ShopAssistantProductCard, ShopAssistantReply } from "./shop-assistant-types";
import { catalogPhotoCode, normalizeTelegramProductImageCode } from "./telegram-product-image";

// A single visible card can still be a substitute or a truncated choice list.
export function identifiedProduct(facts: ShopAssistantReply, message: string) {
  const item = facts.products?.length === 1 ? facts.products[0] : null;
  const intent = facts.meta?.intent;
  if (!item?.id || !item.code || !(item.stockUnits > 0 && item.unitPriceValue > 0) ||
      facts.searchClarification?.length || facts.meta?.requiresAdvisor || (facts.catalogMatchCount ?? 1) > 1 ||
      /https?:|www\.|[\r\n]/i.test(item.code + item.name)) return null;
  const singleOption = intent === "semantic-options" && facts.catalogMatchCount === 1;
  if (!singleOption && (facts.contextProductCode !== item.code ||
      (intent && !["product-detail", "exact-model"].includes(intent)))) return null;
  // Leave specific follow-up questions to the verified answer for that turn.
  const query = words(message);
  if (/\b(envios?|entrega|direccion|horario|garantia|soporta|mide|incluye|compatible|funciona|sirve|diferencia|alternativas?|similares?|barato|presupuesto|cotiza|cotizacion)\b/.test(query) ||
      /^(y |cuantas? unidades|por mayor|precio$|stock$)/.test(query)) return null;
  return item;
}

function publicLabel(product: ShopAssistantProductCard) {
  let name = getPublicProductName(product.name);
  if (name === name.toUpperCase()) {
    name = name.replace(/\b[A-ZÁÉÍÓÚÑ]{4,}\b/g, word => word.toLowerCase())
      .replace(/\bcolchon\b/gi, "colchón");
    name = name.charAt(0).toUpperCase() + name.slice(1);
  }
  const code = product.code;
  return (" " + words(name) + " ").includes(" " + words(code) + " ") ? name : name + " (" + code + ")";
}

function* details(product: ShopAssistantProductCard) {
  const title = words(getPublicProductName(product.name));
  for (const raw of [product.description, product.technicalSpecs, ...(product.specifications ?? []).map(s => s.name + ": " + s.value)]) {
    for (const line of raw?.split(/\r?\n/) ?? []) {
      const text = line.replace(/\*\*/g, "").replace(/^\s*[-•]\s*/, "").replace(/^material:\s*/i, "").trim();
      const normalized = words(text);
      if (!normalized || text.length > 90 || title.includes(normalized) || normalized.includes(title) ||
          /https?:|www\.|[@<>$?¿]|s\s*\/|\b\d{7,}\b/i.test(text) ||
          /\b(precios?|stock|pagos?|yape|soles|whatsapp|pedidos?|envios?|descuentos?)\b/.test(normalized)) continue;
      yield /[.!?]$/.test(text) ? text : text + ".";
    }
  }
}

function catalogPhoto(product: ShopAssistantProductCard, policy: Policy) {
  return product.stockUnits > 0 && policy.matchPhoto && product.telegramImageUrl &&
    catalogPhotoCode(product.telegramImageUrl) === product.code ? product.telegramImageUrl : null;
}

export function comparisonDraft(facts: ShopAssistantReply, message: string, evidence: Evidence, policy: Policy) {
  const intent = facts.meta?.intent;
  if (facts.meta?.requiresAdvisor || facts.searchClarification?.length || facts.contextProductCode ||
      (intent && !["semantic-options", "exact-model", "companion-options"].includes(intent)) ||
      /\b(envios?|entrega|direccion|horario|garantia|soporta|mide|incluye|compatible|funciona|sirve|cotiza|cotizacion|mayor|mayorista|unidades|docena|caja cerrada)\b/.test(words(message))) return;
  const cards = (facts.products ?? []).filter((p, i, all) =>
    p.id && p.name && p.code && normalizeTelegramProductImageCode(p.code) === p.code &&
    p.stockUnits > 0 && p.unitPriceValue > 0 && p.unitPrice && !/https?:|www\.|[\r\n]/i.test(p.name + p.unitPrice) &&
    all.findIndex(other => other.code === p.code || other.id === p.id) === i).slice(0, policy.products);
  if (cards.length < 2) return;
  return quoteOptions(cards, evidence, policy);
}

export function quoteOptions(cards: ShopAssistantProductCard[], evidence: Evidence, policy: Policy) {
  const specs = cards.map(card => [...new Set(details(card))]);
  const question = policy.tone === "formal" ? "¿Cuál prefiere? Puede indicarme el número."
    : policy.tone === "direct" ? "¿Cuál prefieres?" : "¿Cuál te interesa? Puedes decirme el número.";
  const products = cards.map((card, i) => {
    const label = publicLabel(card);
    const suffix = " (" + card.code + ")";
    let title = label.endsWith(suffix) ? label.slice(0, -suffix.length)
      : label.split(/\s+/).filter(word => word.toLowerCase() !== card.code.toLowerCase()).join(" ") || label;
    let detail = specs[i].find(line => !specs.some((other, j) => j !== i && other.includes(line))) ?? specs[i][0];
    const size = /\b\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?){1,2}\s*(?:cm|mm|m)\b/i.exec(title)?.[0];
    if (size && !detail) {
      detail = "Medidas de " + size.toLowerCase().replace(/\s*[x×]\s*/g, " × ").replace(/\s*(cm|mm|m)$/, " $1") + ".";
      title = title.replace(size, "").replace(/\s+/g, " ").trim() || title;
    }
    const short = title.length > 70 ? title.slice(0, 67).trimEnd() + "…" : title;
    const heading = (i + 1) + ". " + short + suffix;
    const caption = [heading, detail, card.unitPrice + " por unidad", i === cards.length - 1 && question].filter(Boolean).join("\n");
    return { id: card.id, name: card.name, code: card.code, price: card.unitPrice, stock: card.stockUnits,
      photo: catalogPhoto(card, policy), caption };
  });
  // Keep the alternative single text message within the bounded history window.
  let text = products.map(p => p.caption).join("\n\n");
  if (text.length > 590) {
    text = products.map(p => p.caption.split("\n")[0] + "\n" + p.price + " por unidad").join("\n\n") + "\n" + question;
  }
  return { status: 200 as const, text, evidence: { ...evidence, comparison: true, products } satisfies Evidence };
}

// Read only a complete, consecutive list from the adviser. Never infer a SKU
// from the customer's message or reuse amounts from history in the reply.
export function previousOption(query: string, history: Array<{ role: string; text: string }>) {
  const choice = /^(?:(?:quiero|me interesa|prefiero|dame|me quedo con) )?(?:el |la )?(?:(?:opcion|modelo|numero) )?([1-5]|primer[oa]|segund[oa]|tercer[oa]|cuart[oa]|quint[oa]|mas (?:barat|economic)[oa])(?: por favor| porfa)?$/.exec(words(query))?.[1];
  if (!choice || !/\n¿Cuál [^\n]+$/.test(history.at(-1)?.text.trim() ?? "")) return;
  const options: { index: number; code: string; price: number }[] = [];
  for (const turn of history.slice(-5).reverse()) {
    if (turn.role !== "assistant") break;
    const parts = turn.text.trim().split(/\n\n(?=[1-5]\. )/);
    for (const part of parts.reverse()) {
      const match = /^([1-5])\. [^\n]+ \(([A-Za-z0-9._-]+)\)\n(?:[^\n]+\n)?S\/ (\d+\.\d{2}) por unidad(?:\n¿Cuál [^\n]+)?$/.exec(part);
      if (!match || (options.length && Number(match[1]) !== options[0].index - 1) ||
        options.some(p => p.code === match[2])) return;
      options.unshift({ index: Number(match[1]), code: match[2], price: Number(match[3]) });
    }
    if (options[0]?.index === 1) break;
  }
  if (options.length < 2 || options[0].index !== 1) return;
  if (choice.startsWith("mas ")) {
    const min = Math.min(...options.map(item => item.price));
    const cheapest = options.filter(item => item.price === min);
    return cheapest.length === 1 ? cheapest[0].code : null;
  }
  const number = Number(choice) || ["primer", "segund", "tercer", "cuart", "quint"].indexOf(choice.slice(0, -1)) + 1;
  return options[number - 1]?.code ?? null;
}

export function quoteMatch(product: ShopAssistantProductCard, evidence: Evidence, policy: Policy) {
  const stock = Math.max(0, product.stockUnits);
  const title = publicLabel(product);
  const photo = evidence.selected ? null : catalogPhoto(product, policy);
  const question = policy.tone === "formal" ? "¿Este es el producto que busca?" : "¿Este es el producto que buscas?";
  const min = product.wholesaleMinQty;
  const wholesale = product.wholesalePrice && Number(product.wholesalePriceValue) > 0 &&
    Number(product.wholesalePriceValue) < product.unitPriceValue && min > 1 && min <= stock;
  const price = product.unitPrice + " por unidad" + (wholesale
    ? " · Desde " + min + " unidades, " + product.wholesalePrice + " c/u"
    : stock === 1 ? " · Queda 1 unidad" : " · " + stock + " unidades disponibles");
  const summary = details(product).next().value;
  const label = title.length > 110 ? title.slice(0, 90).trimEnd() + "… (" + product.code + ")" : title;
  const body = summary && label.length + summary.length + price.length + question.length <= 270
    ? [label, summary, price].join("\n")
    : label + " · " + price;
  const text = stock <= 0 ? title + " está agotado por el momento."
    : evidence.focus ? focusedAnswer(evidence.focus, product, policy, title)
    : evidence.selected ? label + " · " + product.unitPrice + " por unidad.\n" +
      (policy.tone === "formal" ? "¿Cuántas unidades necesita?" : "¿Cuántas unidades necesitas?")
    : (policy.tone === "direct" ? "" : "¡Sí! ") + question + "\n" + body;
  return { status: 200 as const, text, evidence: { ...evidence, recognized: true, products: [{
    id: product.id, name: product.name, code: product.code, price: product.unitPrice, stock, photo,
  }] } satisfies Evidence };
}

export async function answerForProduct(product: ShopAssistantProductCard, evidence: Evidence, policy: Policy,
  context: Pick<Context, "message" | "recentMessages">, deps: Services) {
  const focus = await questionFocus(product, context.message, context.recentMessages);
  if (focus) {
    const names = { volume: "Precio por cantidad", stock: "Stock", spec: "Dato de la ficha", price: "Precio",
      shipping: "Envíos", location: "Ubicación", hours: "Horario" };
    evidence = { ...evidence, focus, reason: evidence.reason + " · " +
      (focus.topic === "spec" && !focus.detail ? "Detalle pendiente de confirmar" : names[focus.topic]) };
    if (focus.topic === "shipping" || focus.topic === "location" || focus.topic === "hours") {
      const ask = focus.topic === "shipping" ? "envíos" : focus.topic === "location" ? "ubicación" : "horario de atención";
      const facts = await deps.findFacts({ message: ask, recentMessages: [], maxProductCards: 1 }).catch(() => null);
      if (facts?.meta?.intent === focus.topic) {
        const text = facts.text.split("Ubicación:")[0].trim().replace(/;\s*([a-z])/g, (_, next: string) => ". " + next.toUpperCase());
        if (text.length <= 240 && !/https?:|www\./.test(text)) focus.storeAnswer = text;
      }
    }
  }
  return quoteMatch(product, evidence, policy);
}
