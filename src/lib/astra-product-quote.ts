import { words, type Evidence, type Policy } from "./astra-policy";
import { getPublicProductName } from "./product-name";
import type { ShopAssistantProductCard, ShopAssistantReply } from "./shop-assistant-types";
import { catalogPhotoCode } from "./telegram-product-image";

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

function detail(product: ShopAssistantProductCard) {
  const title = words(product.name);
  for (const raw of [product.description, product.technicalSpecs]) {
    for (const line of raw?.split(/\r?\n/) ?? []) {
      const text = line.replace(/\*\*/g, "").replace(/^\s*[-•]\s*/, "").replace(/^material:\s*/i, "").trim();
      const normalized = words(text);
      if (!normalized || text.length > 90 || title.includes(normalized) || normalized.includes(title) ||
          /https?:|www\.|[@<>$]|s\s*\/|\b\d{7,}\b/i.test(text) ||
          /\b(precios?|stock|pagos?|yape|soles|whatsapp|pedidos?|envios?|descuentos?)\b/.test(normalized)) continue;
      return /[.!?]$/.test(text) ? text : text + ".";
    }
  }
  return "";
}

export function quoteMatch(product: ShopAssistantProductCard, evidence: Evidence, policy: Policy) {
  const stock = Math.max(0, product.stockUnits);
  const title = publicLabel(product);
  const photo = stock > 0 && policy.matchPhoto && product.telegramImageUrl &&
    catalogPhotoCode(product.telegramImageUrl) === product.code ? product.telegramImageUrl : null;
  const question = policy.tone === "formal" ? "¿Este es el producto que busca?" : "¿Este es el producto que buscas?";
  const min = product.wholesaleMinQty;
  const wholesale = product.wholesalePrice && Number(product.wholesalePriceValue) > 0 &&
    Number(product.wholesalePriceValue) < product.unitPriceValue && min > 1 && min <= stock;
  const price = product.unitPrice + " por unidad" + (wholesale
    ? " · Desde " + min + " unidades, " + product.wholesalePrice + " c/u"
    : stock === 1 ? " · Queda 1 unidad" : " · " + stock + " unidades disponibles");
  const summary = detail(product);
  const label = title.length > 110 ? title.slice(0, 90).trimEnd() + "… (" + product.code + ")" : title;
  const body = summary && label.length + summary.length + price.length + question.length <= 270
    ? [label, summary, price].join("\n")
    : label + " · " + price;
  const text = stock > 0
    ? (policy.tone === "direct" ? "" : "¡Sí! ") + question + "\n" + body
    : title + " está agotado por el momento.";
  return { status: 200 as const, text, evidence: { ...evidence, recognized: true, products: [{
    id: product.id, name: product.name, code: product.code, price: product.unitPrice, stock, photo,
  }] } satisfies Evidence };
}
