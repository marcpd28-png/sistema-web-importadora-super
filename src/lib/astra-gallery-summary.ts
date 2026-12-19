import { words, type Policy, type ShoppingMemory } from "./astra-policy";
import { getPublicProductName } from "./product-name";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

const price = (card: Card) => card.unitPrice.replace(/\.00$/, "");
const clean = (text: string | null) => {
  const value = (text || "").split(" (")[0].trim();
  return /^[\p{L}\d][\p{L}\d .&+-]{0,45}$/u.test(value) && !/www\.|\.\w{2,}$|\d{7}/i.test(value) ? value : "";
};

const fanTypes: [string, RegExp][] = [
  ["De mano", /\bmano\b/], ["Para carro", /\b(carro|auto|automovil)\b/],
  ["De escritorio", /\b(mesa|escritorio|desktop)\b/], ["De torre", /\btorre\b/],
  ["Industriales", /\bindustrial\b/],
];

// Derive every amount from refreshed, sellable cards. Only the overview is
// shortened. Its ordering and grouping never truncate or reorder the photos.
export function nextTopic(search: ShoppingMemory, cards: Card[]) {
  const asked = new Set(search.asked);
  const fans = /\b(ventilador(?:es)?|fans?)\b/.test(search.query);
  const specific = search.specific || /\b(mesa|torre|techo|mano|laptop|pc|celular|carro|industrial)\b/.test(search.query);
  if (fans && !search.use && !specific && !asked.has("use")) return "use";
  if (fans && search.use === "casa" && !search.room && !specific && !asked.has("room")) return "room";
  if (search.max === undefined && !asked.has("budget") && new Set(cards.map(c => c.unitPriceValue)).size > 1) return "budget";
  if (!specific && !asked.has("model")) return "model";
  return "";
}

export function gallerySummary(cards: Card[], policy: Policy, search?: ShoppingMemory) {
  const sorted = [...cards].sort((a, b) => a.unitPriceValue - b.unitPriceValue);
  const first = sorted[0];
  const titles = sorted.map(c => words(getPublicProductName(c.name)));
  const fans = titles.every(t => /\b(ventilador|fan)\b/.test(t) && !/\b(cooler|celular|laptop|pc|heater|repuesto)\b/.test(t));
  const speakers = titles.every(t => /\b(parlante|speaker|boombox)\b/.test(t));
  const category = clean(first.category);
  const common = category && sorted.every(c => words(clean(c.category)) === words(category)) ? category.toLocaleLowerCase("es") : "";
  const type = fans ? "ventiladores" : speakers ? "parlantes" : common;
  const brand = clean(first.brand);
  const sameBrand = brand && sorted.every(c => words(clean(c.brand)) === words(brand));
  const jbl = speakers && titles.every(t => /\bjbl\b/.test(t));
  const qualifier = jbl ? "JBL" : sameBrand ? brand : "";
  const subject = [type || "opciones", qualifier && !words(type).includes(words(qualifier)) ? qualifier : ""].filter(Boolean).join(" ");
  // Several imported items carry S/ 1 or less, including high-value equipment.
  // Retain the original price on its own card for review, not as a minimum.
  const checkPrice = sorted.some(c => c.unitPriceValue <= 1);
  const home = search?.use === "casa";
  const intro = search?.room ? "Para ese ambiente, " : home ? "Para casa, " :
    search?.use === "oficina" ? "Para oficina, " : search?.max !== undefined ? "Dentro de ese presupuesto, " : "";
  const lead = (intro || (policy.tone === "direct" ? "" : "¡Sí! " + (policy.emoji ? "😊 " : ""))) +
    (intro ? "tenemos " : "Tenemos ") + subject + (checkPrice ? " disponibles." :
      (first.unitPriceValue === sorted.at(-1)!.unitPriceValue ? " a " : " desde ") + price(first) + ".");
  const types: typeof fanTypes = home ? [
    ["De escritorio", /\b(mesa|escritorio|desktop)\b/], ["Con enfriador de aire", /\benfriador\b/],
    ["De techo con luz", /\btecho\b.*\bluz\b|\bluz\b.*\btecho\b/], ["De torre", /\btorre\b/],
    ["Con control remoto", /\bcontrol remoto\b/],
  ] : fanTypes;
  const fanGroups = fans ? types.flatMap(([name, rule]) => {
    const i = titles.findIndex(t => rule.test(t));
    return i < 0 ? [] : [name + " desde " + price(sorted[i])];
  }) : [];
  // For a new category the catalogue itself supplies the group names. If
  // groups would be ambiguous, show actual examples instead.
  function groups(by: (card: Card) => string) {
    const minima = new Map<string, string>();
    for (const card of sorted) {
      const key = by(card);
      if (key && !minima.has(words(key))) minima.set(words(key), key + " desde " + price(card));
    }
    return minima.size >= 2 && minima.size < cards.length ? [...minima.values()].slice(0, 5) : [];
  }
  const brands = groups(c => clean(c.brand));
  const lines = checkPrice ? [] : fanGroups.length >= 2 ? fanGroups : brands.length ? brands : (!type ? groups(c => clean(c.category)) : []);
  if (!lines.length) {
    for (const card of sorted.filter(c => c.unitPriceValue > 1).slice(0, 4)) {
      const name = getPublicProductName(card.name).replace(/^\([^)]*\)\s*/, "").replace(/\s+/g, " ").trim();
      const short = name.length > 62 ? name.slice(0, 59).trimEnd() + "…" : name;
      lines.push(short + " · " + price(card));
    }
  }
  const formal = policy.tone === "formal";
  const topic = search?.next ?? (fanGroups.length >= 2 ? "use" : "model");
  const question = topic === "use"
    ? (formal ? "¿Lo busca para casa, oficina, carro o uso personal?" : "¿Lo buscas para casa, oficina, carro o uso personal?")
    : topic === "room" ? (formal ? "¿Es para una habitación, una sala o un ambiente más grande?" : "¿Lo necesitas para una habitación, una sala o un ambiente más grande?")
    : topic === "budget" ? (formal ? "¿Qué presupuesto tiene en mente?" : "¿Qué presupuesto tienes en mente?")
    : topic === "model" ? (formal ? "¿Qué modelo le interesa?" : "¿Qué modelo te interesa?") : "";
  const summary = [lead, ...lines.map(line => "• " + line), question].filter(Boolean).join("\n");
  return summary.length <= 590 ? summary : lead + "\n" + question;
}
