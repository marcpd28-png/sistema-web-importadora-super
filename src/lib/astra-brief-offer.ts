import { catalogFamilyKey } from "./catalog-product-family";
import type { CatalogIdentity } from "./catalog-query";
import { galleryQuery, gallerySelection } from "./astra-gallery-filter";
import { words } from "./astra-policy";
import { getPublicProductName } from "./product-name";
import { publicLabel } from "./astra-product-quote";
import { priceForQuantity } from "./astra-question";
import { windowMs } from "./astra-sales-context";
import type { Turn } from "./whatsapp-draft";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

// Parse only the whole inquiry. Never discard an unrecognized brand, model,
// service question, quantity, budget or condition to get a broader match.
const intro = /^(?:(?:quiero|quisiera|necesito|deseo|busco|me interesa|me interesan|tendra[n]?|tienes?|tienen|venden|manejan|hay|me muestra[s]?|me da[s]?|cuentan con|que modelos de|que|cuanto (?:esta[n]?|cuesta[n]?)|precios?|de|del|los|las|el|la|un|una|unos|unas|ver) )+/;
const ending = / (?:precios?|tienes?|tienen|venden|hay|disponibles?|cuanto (?:esta[n]?|cuesta[n]?))$/;
const cheap = /\b(?:barat[oa]s?|economic[oa]s?)$/;
const fan = /^ventilador(?:es)?\b/;
const mount = /^(?:(?:para|de|del|en|con|tipo) )?(?:(?:la|el) )?(pared|muro|techo|pedestal|pie|piso|torre|mesa|escritorio|mano|carro|auto|industrial(?:es)?|portatil(?:es)?|recargables?|control(?: remoto)?|luz)(?: (?:con )?(luz|control(?: remoto)?))?$/;
const detail = /^(?:bluetooth|inalambric[oa]s?|con (?:microfonos?|luces|cable)|recargables?|portatil(?:es)?|de (?:vincha|diadema|seguridad|vigilancia|aire|mano|agua|mesa|pared)|para (?:ninos|ninas|carro|karaoke)|karaoke|gamer|led|wifi|solar(?:es)?|inteligentes?)$/;
type Inquiry = { query: string; types?: string[]; cheap: boolean; clarify?: boolean; party?: boolean; max?: number };
type Fact = "speed" | "power" | "runtime";
export type ShortOffer = {
  fact?: Fact;
  query?: string; missing?: string[]; alternative?: boolean; clarify?: boolean; quantity?: number; max?: number;
  mounts?: { code: string; type: string }[];
};
const quantityQuestion = "¿Cuántas unidades te gustaría llevar?";
const alternativeQuestion = "¿Te sirve esta opción?";
const choiceQuestion = "¿Cuál te interesa para tu pedido?";

function fanType(value: string) {
  const match = mount.exec(value.replace(fan, "").trim());
  if (!match) return;
  const type = match[1].replace(/^muro$/, "pared").replace(/^pie$/, "pedestal")
    .replace(/^escritorio$/, "mesa").replace(/^auto$/, "carro").replace(/^industriales$/, "industrial")
    .replace(/^portatiles$/, "portatil").replace(/^recargables$/, "recargable");
  return [type, match[2]].filter(Boolean).join(" con ");
}

export function briefInquiry(q: string, previous?: string): Inquiry | undefined {
  const price = / hasta (?:s )?([1-9]\d{0,4})(?: soles)?$/.exec(q);
  if (!price) return interest(q, previous);
  const request = interest(q.slice(0, price.index), previous);
  if (request && !request.clarify) return { ...request, max: Number(price[1]) };
}

function interest(q: string, previous?: string): Inquiry | undefined {
  if (!q || q.length > 130 || /\d/.test(q)) return;
  const subject = q.replace(/^(?:y |mejor |ahora )/, "").replace(intro, "").replace(ending, "");
  const economy = cheap.test(subject);
  const text = subject.replace(cheap, "").trim();
  const heat = /^(?:algo )?para (?:combatir |aliviar )?(?:el )?calor$/.test(text);
  const fanRequest = fan.test(text);
  const preference = text.replace(fan, "").trim();
  const types = preference.split(/ (?:o|y) /).map(fanType);
  const room = /^para (?:(?:mi|el|la|una?) )?(?:casa|oficina|sala|cuarto|dormitorio|habitacion)$/.test(preference);
  if (heat || (fanRequest && !preference) || (room && (fanRequest || /\bventilador(?:es)?\b/.test(previous ?? ""))))
    return { query: "ventilador", types: [], cheap: economy };
  if (types.length <= 2 && types.every((t): t is string => !!t)) {
    if (fanRequest || (previous && /\bventilador(?:es)?\b/.test(previous)))
      return { query: "ventilador " + types.join(" o "), types: [...new Set(types)], cheap: economy };
    if (!previous && /^(?:de |para |para la )?(?:pared|techo)$/.test(text))
      return { query: "", cheap: false, clarify: true };
  }
  if (/^parlantes? para fiestas?$/.test(text)) return { query: "parlante", party: true, cheap: economy };
  if (/^(?:power ?banks?|cargador(?:es)? portatil(?:es)?|baterias? externas?)$/.test(text))
    return { query: "powerbank", cheap: economy };
  if (/^(?:reloj(?:es)? inteligentes?|smart ?watch(?:es)?)$/.test(text)) return { query: "smartwatch", cheap: economy };
  const qualified = detail.test(text) && previous && /\b(?:audifonos?|auriculares?)\b/.test(previous)
    ? "audifonos " + text : text;
  const [noun, ...rest] = qualified.split(" ");
  const family = catalogFamilyKey(noun);
  if (!family || (!rest.length && family === "camera")) return;
  if (["adult", "accessory", "fan", "robot"].includes(family) || (rest.length && !detail.test(rest.join(" ")))) return;
  const query = galleryQuery(qualified);
  if (query && catalogFamilyKey(query) === family) return { query, cheap: economy };
}

// Accept only an explicit list of installation modes in the structured field.
// A warning, accessory description or an unsupported mode cannot be a match.
function singleField(specs: string | null | undefined, field: string) {
  const lines = (specs ?? "").split(/\r?\n/).map(s => s.replace(/\*\*/g, "").replace(/^\s*[-•]?\s*/, ""))
    .filter(s => s.includes(":") && s.split(":")[0].trim().toLowerCase() === field);
  return lines.length === 1 ? lines[0].split(":").slice(1).join(":").toLowerCase().trim() : "";
}

function mounts(specs?: string | null) {
  const values = singleField(specs, "montaje").split(/\s*,\s*|\s+(?:y|o)\s+/);
  return values.every(s => /^(?:pared|pedestal|techo|mesa|piso)$/.test(s)) ? values : [];
}

function hasType(name: string, type: string, specs?: string | null) {
  const title = words(getPublicProductName(name));
  if (/\b(?:sin|no|soporte|repuesto|accesorio|tipo ventilador|calefactor)\b/.test(title)) return false;
  return type.split(" con ").every(term => {
    if (mounts(specs).includes(term)) return true;
    if ((term === "control" || term === "control remoto") && singleField(specs, "control") === "control remoto") return true;
    if (term === "luz" && /^(?:luz )?led(?: regulable)?$/.test(singleField(specs, "iluminación"))) return true;
    if (term === "pared") return /\b(?:pared|muro|mural|wall)\b/.test(title);
    if (term === "pedestal") return /\b(?:pedestal|de pie)\b/.test(title);
    if (term === "mesa") return /\b(?:mesa|escritorio|desktop)\b/.test(title);
    if (term === "carro") return /\b(?:auto|carro|automovil)\b/.test(title);
    if (term === "luz") return /\b(?:luz|luces)\b/.test(title);
    return (" " + title + " ").includes(" " + term + " ");
  });
}

export function briefOptions<T extends CatalogIdentity>(request: Inquiry, available: T[], limit: number) {
  const offer: ShortOffer = { query: request.query, max: request.max };
  if (request.clarify) return { offer: { clarify: true }, items: [] as T[] };
  const query = request.types ? "ventilador" : request.query;
  const selection = gallerySelection(query, available);
  if (selection.query !== query || !selection.rows.length) return;
  const ids = new Set(selection.rows.map(r => r.id));
  const rows = available.filter(r => ids.has(r.id) && !/\b(?:duplicado|regalo|obsequio|repuesto)\b/.test(words(r.name)) &&
    !r.code.endsWith(".") && (request.max === undefined || Number(r.unitPrice) <= request.max)).sort((a, b) =>
    Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code));
  const count = Math.min(limit, request.cheap ? 1 : 2);
  if (!request.types) {
    const items = rows.filter(r => !/\b(?:sin|no)\b/.test(words(r.name)) &&
      (!request.party || /\b(?:partybox|fiestas?)\b/.test(words(r.name)))).slice(0, count);
    if (items.length || request.max) return { offer, items };
    return;
  }
  const picks = new Set<T>();
  const types = request.types.length ? request.types : ["mesa", "torre"];
  if (!request.types.length && request.cheap && rows.length) return { items: rows.slice(0, 1), offer };
  const missing: string[] = [];
  for (const type of types) {
    const match = rows.find(r => hasType(r.name, type)) ?? rows.find(r => hasType(r.name, type, r.technicalSpecs));
    if (match) {
      picks.add(match);
      if (!hasType(match.name, type)) (offer.mounts ??= []).push({ code: match.code, type });
    }
    else if (request.types.length) missing.push(type);
  }
  if (missing.length) offer.missing = missing;
  if (!picks.size) {
    const other = ["torre", "mesa", "techo", "mano"].map(t => rows.find(r => hasType(r.name, t))).find(Boolean);
    if (other) {
      picks.add(other);
      offer.alternative = missing.length > 0;
    }
  }
  if (!picks.size && !missing.length && !request.max) return;
  return { items: [...picks].slice(0, count), offer };
}

const fanLabel = (type: string) => {
  if (type.startsWith("control") || type === "luz") return "con " + type;
  if (/^(?:industrial|portatil|recargable)/.test(type)) return type.replace("portatil", "portátil");
  return "de " + type;
};

function label(card: Card) {
  const name = words(getPublicProductName(card.name));
  if (/\bfoco\b/.test(name) && /\bventilador\b/.test(name) && /\btecho\b/.test(name))
    return "Foco ventilador de techo" + (/\bluz led\b/.test(name) ? " con luz LED" : "") + " (" + card.code + ")";
  const full = publicLabel(card).replace(/^ventilador torre/i, "Ventilador de torre")
    .replace(/\b(?:CON|DE|PARA|DEL)\b/g, m => m.toLowerCase());
  const suffix = " (" + card.code + ")";
  if (full.length > 70) return full.slice(0, 48).trim() + "…" + suffix;
  if (full.endsWith(suffix) || /[()]/.test(card.code)) return full;
  const title = full.toLowerCase().endsWith(" " + card.code.toLowerCase()) ? full.slice(0, -card.code.length).trim() : full;
  return title + suffix;
}

// A bare number is a quantity only after Astra asked for it on a single
// verified offer. Never infer this from a buyer's pasted text or an old chat.
function factQuestion(q: string): Fact | undefined {
  const question = q.replace(/^y /, "").replace(/ por favor$/, "");
  if (/^cuantas velocidades(?: tiene| trae)?$/.test(question)) return "speed";
  if (/^(?:que potencia|cuantos (?:watts|vatios))(?: tiene| trae)?$/.test(question)) return "power";
  if (/^(?:cuanto (?:le )?dura (?:la|su) bateria|que autonomia tiene)$/.test(question)) return "runtime";
}

// The verified offer carries a field selector only. Re-read the published record
// on refresh and reject duplicate, missing, inconsistent or free-form values.
function shortFact(card: Card, fact: Fact) {
  if (!card.published || !card.technicalSpecs || !card.specifications) return;
  const field = fact === "speed" ? "Velocidad" : fact === "power" ? "Potencia declarada" : "Autonomía máxima";
  const values = card.specifications.filter(s => s.name.toLowerCase() === field.toLowerCase());
  if (values.length !== 1) return;
  const value = values[0].value;
  if (singleField(card.technicalSpecs, field.toLowerCase()) !== value.toLowerCase()) return;
  if (fact === "speed" && /^[1-9]\d? velocidades$/.test(value)) return "Tiene " + value;
  if (fact === "power" && /^[1-9]\d{0,3}(?:,\d)? W$/.test(value)) return "Su potencia declarada es de " + value;
  if (fact === "runtime" && /^Hasta [1-9]\d?(?:,\d)? h(?: según uso| sin ANC| por carga)?$/.test(value))
    return "La batería dura " + value.toLowerCase();
}

export function offerReply(q: string, turns: Turn[], history: number): { code: string; quantity?: number; fact?: Fact } | undefined {
  const fact = factQuestion(q);
  const explicit = /\b([a-z]{1,5}\d{2,6}(?:-[a-z0-9]{1,15})?)[?.! ]*$/i.exec(turns[0].content);
  if (explicit) {
    const code = explicit[1].toUpperCase();
    const ending = " " + words(code);
    if (q.endsWith(ending)) {
      const requested = factQuestion(q.slice(0, -ending.length).replace(/ (?:de|del|el|la|de la)$/, ""));
      if (requested) return { code, fact: requested };
    }
  }
  const previous = turns.slice(1, history + 1);
  for (const t of previous) {
    if (!t.astraReply || t.direction !== "OUTBOUND" || t.status === "failed" || t.status === "deleted" ||
      turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs) return;
    const text = t.content.trim();
    if (t.outgoingPhoto && !text.includes("S/")) continue;
    const codes = [...text.matchAll(/\(([^()\n]{1,64})\) a S\/\s*[\d.,]+\.\s*$/gm)].map(m => m[1]);
    if (!codes.length || codes.length !== (text.match(/ a S\//g) ?? []).length) return;
    if (codes.length === 2 && text.endsWith(choiceQuestion)) {
      if (/^(?:el |la )?primer[oa]$/.test(q)) return { code: codes[0] };
      if (/^(?:el |la )?segund[oa]$/.test(q)) return { code: codes[1] };
    }
    if (codes.length !== 1 || !(text.endsWith(quantityQuestion) || text.endsWith(alternativeQuestion))) return;
    if (fact && text.endsWith(quantityQuestion)) return { code: codes[0], fact };
    if (/^(?:si|dale|me sirve|si me sirve|lo quiero)$/.test(q)) return { code: codes[0] };
    const n = /^(?:si )?(?:quiero |dame |necesito |llevo |serian )?([1-9]\d{0,2}|un[oa]?|dos|tres|cuatro|cinco|seis|diez)(?: unidad(?:es)?)?(?: por favor)?$/.exec(q)?.[1];
    if (!n) return;
    const numbers: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, diez: 10 };
    return { code: codes[0], quantity: numbers[n] || Number(n) };
  }
}

export function briefText(offer: ShortOffer, cards: Card[]) {
  if (offer.fact) {
    if (cards.length !== 1 || cards[0].code !== offer.query || cards[0].unitPriceValue <= 1 || cards[0].stockUnits < 1) return;
    const line = shortFact(cards[0], offer.fact);
    if (!line) return;
    return line + ".\n" + label(cards[0]) + " a " + cards[0].unitPrice + ".\n" + quantityQuestion;
  }
  if (offer.clarify) return "¿Qué producto buscas para instalar ahí?";
  const max = offer.max;
  if (max && cards.some(c => c.unitPriceValue > max)) return;
  if (offer.max && !cards.length) return "No tengo esa opción confirmada dentro de tu presupuesto. ¿Qué otro modelo te serviría?";
  if (offer.quantity && cards.length === 1) {
    const card = cards[0], q = offer.quantity;
    const stock = card.stockUnits === 1 ? "Solo queda 1 unidad." : "Solo quedan " + card.stockUnits + " unidades.";
    if (q > card.stockUnits) return label(card) + ". " + stock + " ¿Te sirve esa cantidad?";
    const price = priceForQuantity(card, q);
    return label(card) + " · " + q + (q === 1 ? " unidad" : " unidades") + " a " + price.unit +
      " c/u. Total " + price.total + ".\n¿Prefieres envío o recojo en tienda?";
  }
  const lines: string[] = [];
  if (offer.missing?.length)
    lines.push("No tengo confirmado un ventilador " + offer.missing.map(fanLabel).join(" ni ") +
      (offer.max ? " dentro de tu presupuesto." : "."));
  for (const card of cards) {
    const required = offer.mounts?.filter(m => m.code === card.code);
    if (required?.some(m => !hasType(card.name, m.type, card.technicalSpecs))) return;
    const modes = mounts(card.technicalSpecs);
    const facts: string[] = [];
    if (required?.length && modes.length) facts.push("Montaje en " + modes.join(", "));
    if (required?.some(m => /\bcontrol\b/.test(m.type)) && singleField(card.technicalSpecs, "control") === "control remoto")
      facts.push("Control remoto");
    if (required?.some(m => /\bluz\b/.test(m.type)) && !hasType(card.name, "luz")) facts.push("Luz LED");
    const mounting = facts.length ? facts.join(" · ") + ".\n" : "";
    const text = mounting + label(card) + " a " + card.unitPrice + ".";
    lines.push(offer.alternative ? "Como alternativa tengo un " + text[0].toLowerCase() + text.slice(1) : text);
  }
  lines.push(!cards.length ? "¿Te serviría otro tipo de ventilador?" :
    offer.alternative ? alternativeQuestion : cards.length === 1 ? quantityQuestion : choiceQuestion);
  const body = lines.join("\n");
  return body.length <= 300 ? body : undefined;
}
