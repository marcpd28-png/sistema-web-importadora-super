import { selected } from "./astra-options";
import { createHash } from "node:crypto";
import { attributeOptions, attributeRequest, singleField } from "./astra-attribute-search";
import { briefText, offeredItem, offerReply, ordinalOption } from "./astra-brief-offer";
import { colors, normalizeModel } from "./astra-gallery-filter";
import { words, type Policy } from "./astra-policy";
import { normalizeRequest, windowMs } from "./astra-sales-context";
import type { CatalogIdentity } from "./catalog-query";
import { getPublicProductName } from "./product-name";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import type { Turn } from "./whatsapp-draft";

type Inquiry = { subject: string; part: string; quantity?: number; possession: boolean };
export type Contents = { digest: string; quantity?: number; priceRequested?:boolean; partial: boolean; feature?: "control" | "micrófono" };

const otherIntent = /\b(?:comprar|compro|busco|venden?|tienen|tienes|necesito comprar|por separado|aparte|adicional(?:es)?|extra|repuestos?|solo el|solo la|compatible|compatibilidad|sirve|soporta|conectar|envios?|entrega|delivery|flete|garantia|igv|instalacion|mayorista|por mayor|por caja|caja cerrada|cajon|fotos?|imagenes?|cotizacion|cuotas|descuento|regalo|promocion|catalogo|reclamos?)\b/;
const component = /\b(?:accesorios?|mandos?|controles?|control|microfonos?|micros?|mic|cables?|cargador(?:es)?|adaptador(?:es)?|fuentes?|pilas?|baterias?|estuches?|fundas?|maletin|bolsas?|juegos?|joysticks?|audifonos?|auriculares?|parlantes?|tr[ií]podes?|soportes?|receptor(?:es)?|bases?|teclados?|mouse|pad|tarjeta de memoria|memoria sd|panel(?:es)?|vasos?|tapas?|boquillas?|puntas?|correas?|almohadas?|manual(?:es)?|repuestos?|herramientas?)\b/;
const container = /\b(?:en|dentro de|dentro del) (?:la |el |su )?(?:caja|paquete|empaque|kit|combo)\b/g;
const clean = (s: string) => words(s.replace(container, " ")).replace(/^(?:(?:el|la|los|las|del|de|este|ese|esta|esa|su(?! [a-z]{1,4}\d)|modelo|codigo|producto|equipo|articulo|y) )+/, "")
  .replace(/^(?:caja|empaque|paquete) (?:del |de (?:la |el )?)/, "")
  .replace(/^(?:este|ese|esta|esa|eso|esto|producto|equipo|articulo|kit|combo|paquete|caja)$/, "");

// The noun on the other side of "incluye" is a question about the item,
// never another search constraint. Preserve every word of an explicit model.
export function contentsInquiry(raw: string): Inquiry | undefined {
  if (raw.length > 195 || /[<>@]|https?:|www\./i.test(raw)) return;
  let q = normalizeRequest(raw).replace(/^(?:y |por favor |me (?:dices|indicas|confirmas) |(?:quiero|quisiera|necesito) saber (?:si )?)+/, "")
    .replace(/\b(?:q|que es lo que)\b/g, "que").replace(/\b(?:inclulle|inclue)\b/g, "incluye")
    .replace(/\bque viene con\b/g, "con que viene")
    .replace(/\bque (?:accesorios|piezas|componentes) vienen? (?:con|en)\b/g, "que incluye")
    .replace(/\b(?:con que accesorios cuenta|que mas trae|que mas incluye)\b/g, "que incluye")
    .replace(/\b(?:viene|esta) incluid[oa]s? (?:en|con) (?:el |la )?precio\b/g, "viene incluido")
    .replace(/\b(?:trae|incluye) (?:el |la )?(?:precio|compra) (?:de |del )/g, "incluye ")
    .replace(/\b(?:trae|incluye) (?:tambien|ya)\b/g, s => s.split(" ")[0])
    .replace(/ o (?:se compra|se vende|lo compro|hay que comprarlo) (?:aparte|por separado)$/, "")
    .replace(/^(?:precio|cuanto cuesta) (?:del? |el |la )?(.+) y que (incluye|trae)$/, "$1 que $2")
    .replace(/ y (?:el precio|precio|cuanto cuesta|cuanto vale|cuanto esta)$/, "");
  if (otherIntent.test(q) || /\b(?:no|sin|cuanto cuesta|precio (?:del?|por)|mas barato|cambio|problema|defecto)\b/.test(q)) return;
  const order = /^(?:quiero|dame|llevo|quisiera) (\d{1,3}|un[ao]?|dos|tres) (?:unidades? de )?/.exec(q);
  if (order) q = q.slice(order[0].length);
  const quantity = order && (Number(order[1]) || ({ un: 1, una: 1, uno: 1, dos: 2, tres: 3 } as Record<string, number>)[order[1]]);
  const make = (subject: string, part = "", possession = false): Inquiry => ({
    subject: clean(subject), part: clean(part.replace(/\b(?:incluid[oa]s?|tambien|de regalo)\b/g, "")), possession,
    quantity: quantity || undefined,
  });
  const general = /\b(?:que(?: accesorios| componentes| cosas| piezas)? (?:incluyen?|traen?|contienen?|vienen?(?= en (?:la caja|su caja|el paquete|el empaque)| dentro))|con que(?: accesorios)? vienen?|contenido (?:de la caja|del paquete|del kit|del combo)|que hay en la caja|que viene incluid[oa])\b/.exec(q);
  if (general) return make(q.slice(0, general.index) + " " + q.slice(general.index + general[0].length));
  const verb = /\b(incluyen?|traen?|contienen?|vienen? con|tiene|vienen? incluid[oa]s?|estan? incluid[oa]s?)\b/.exec(q);
  if (!verb) return;
  const before = q.slice(0, verb.index).trim().replace(/(?:^| )ya$/, "");
  const after = q.slice(verb.index + verb[0].length).trim();
  const possession = verb[0] === "tiene";
  if (/^(?:que|cuantas?|cuantos?) /.test(before) && !component.test(before)) return;
  if (/\b(?:horas?|voltios?|vatios?|watts?|potencia|velocidades|autonomia|duracion|medidas|capacidad|memoria ram|pulgadas|resolucion|litros|cuanto dura)\b/.test(after) && !component.test(before)) return;
  if (verb[0].includes("incluid")) {
    if (!before) return make("", after);
    return make(after.replace(/^(?:con|en) /, ""), before);
  }
  if (verb[0] === "viene con" && component.test(before) && !/\d/.test(before) && /\d/.test(after) &&
      /^(?:el |la |los |las )/.test(after)) return make(after, before);
  if (before && !/^cuant[ao]s? /.test(before)) {
    if (possession && !component.test(after)) return;
    if (!after && !/^(?:incluye|trae|contiene)$/.test(verb[0])) return;
    return make(before, after, possession);
  }
  if (before) return make(after, before);
  if (possession && !component.test(after)) return;
  if (possession && /^(?:el|la|un|una) .+ (?:del|de la) /.test(after)) return;
  if (/^(?:el|la|un|una) /.test(after) && /\bpara\b/.test(after)) return;
  if (component.test(after) && /\bpara (?:el |la )?[a-z]/.test(after)) return;
  const split = /^(.+?) (?:el|la|del|de la|este|esta|ese|esa) (.+)$/.exec(after);
  if (split && (!/^(?:el|la) /.test(after) || component.test(split[1]))) return make(split[2], split[1], possession);
  const suffix = /^(.+?) ([a-z]{1,5} ?\d{2,6}[a-z]?(?: max| pro| plus)?)$/.exec(after);
  if (suffix && component.test(suffix[1])) return make(suffix[2], suffix[1], possession);
  return make("", after, possession);
}

function previousCode(turns: Turn[], count: number, history: number) {
  const linked = new Set(turns.slice(0, count).flatMap(t => t.productContextCode ? [t.productContextCode] : []));
  if (linked.size) return linked.size === 1 ? [...linked][0] : undefined;
  for (const t of turns.slice(count, history + 1)) {
    if (t.direction !== "OUTBOUND" || (!t.astraReply && !t.webCodes?.length) ||
        t.status === "failed" || t.status === "deleted" || turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs) return;
    const codes = new Set([...(t.webCodes ?? []), ...(t.shopping?.shown ?? []),
      ...[...t.content.matchAll(/\(([^()\n]{1,64})\) (?:a |· )?S\/\s*[\d.,]+/gi)].map(m => m[1])]);
    if (!codes.size && t.outgoingPhoto) continue;
    return codes.size === 1 ? [...codes][0] : undefined;
  }
}

const generations: Record<string, string> = { primera: "1", segunda: "2", tercera: "3", cuarta: "4", quinta: "5" };
const norm = (s: string) => words(s).replace(colors, color => normalizeModel(color))
  .replace(/\bretractable\b/g, "retractil")
  .replace(/\b(?:(primera|segunda|tercera|cuarta|quinta)|(\d{1,2})(?:era|da|ra|ta|a)?) (?:gen|generacion)\b/g,
    (_, name: string, n: string) => (generations[name] ?? n) + " generacion")
  .replace(/\b([a-z]{1,3}) (\d{2,6}[a-z]?)\b/g, "$1$2");
const phrase = (s: string, term: string) => (" " + s + " ").includes(" " + term + " ");
const strip = (s: string) => words(s.replace(/\b(?:de|el|la|del|marca|modelo|codigo)\b/g, " "));
const productWords = (s: string) => norm(strip(s))
  .replace(/\bafeitadora(s?)\b/g, "rasuradora$1")
  .replace(/\bcortador(?:a|es|as)? (?:grama|pasto|cesped)\b/g, "cortador grama");
const audience = /\bpara (?:ninos?|ninas?|bebes?|adultos?|mascotas?)$/;
function subjectTitle(name: string, query: string) {
  // Keep the audience in "cámara para niños", but stop at compatibility
  // phrases such as "funda para cámara". Never search the accessory list.
  const title = words(getPublicProductName(name)).split(/\b(?:compatible con|incluye|con)\b/)[0];
  const head = query.includes(" para ")
    ? title.split(/\bpara\b(?! (?:ninos?|ninas?|bebes?|adultos?|mascotas?)\b)/)[0]
    : title.split(/\bpara\b/)[0];
  return productWords(head);
}

// An ambiguous title can be a useful choice without being proof of a model.
// Do not search the list of accessories or compatibility descriptions.
export function contentsChoices<T extends CatalogIdentity>(subject: string, rows: T[], limit: number) {
  const query = productWords(subject);
  if (query.split(" ").filter(t => /^[a-z]{3,}$/.test(t)).length < 2) return [];
  const found = rows.filter(r => {
    const title = subjectTitle(r.name, query);
    return !/\b(?:pack|combo|repuesto|accesorio)\b/.test(title) && phrase(title, query);
  });
  if (found.some(r => norm(singleField(r.technicalSpecs, "modelo")) === query)) return [];
  return found.length >= 2 && found.length <= Math.min(limit, 3) ? found : [];
}

export const chooseContents = "¿De cuál quieres saber qué incluye?";
export const chooseContentsFormal = "¿De cuál desea saber qué incluye?";

export function contentsChoiceReply(q: string, turns: Turn[], history: number) {
  const t = turns[1];
  if (!history || !t?.astraReply || t.direction !== "OUTBOUND" || t.status === "failed" ||
      t.status === "deleted" || turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs) return;
  const lines = t.content.trim().split(/\r?\n/);
  const ending = lines.pop();
  if (ending !== chooseContents && ending !== chooseContentsFormal) return;
  const codes = lines.map(l => /\(([^()\n]{1,64})\) a S\/\s*[\d.,]+\.$/.exec(l)?.[1]);
  if (codes.length < 2 || codes.length > 3 || codes.some(c => !c) || new Set(codes).size !== codes.length) return;
  const answer = q.replace(/^(?:el|la) /, "");
  const index = ["primer", "segund", "tercer"].findIndex(s => answer === s + "o" || answer === s + "a");
  const selected = index >= 0 ? codes[index] : codes.find(c => c && words(c) === answer);
  if (selected) return contentsInquiry("que incluye " + selected);
}

// Match identity fields only. An accessory's compatibility text and the
// contents of another package must never compete with the main product.
export function contentsProduct<T extends CatalogIdentity>(ask: Inquiry, turns: Turn[], count: number, history: number, rows: T[]) {
  if (count === 1 && turns[0] && !turns[0].productContextCode && ordinalOption(ask.subject) !== undefined) {
    const choice = offerReply(ask.subject, turns, history);
    if (choice) return offeredItem(choice.code, rows);
  }
  const previous = previousCode(turns, count, history);
  const selected = previous ? offeredItem(previous, rows) : undefined;
  if (!ask.subject) return selected;
  const linked = selected?.code;
  const query = productWords(ask.subject);
  if (!query) return;
  const exact = rows.filter(r => words(r.code) === ask.subject);
  if (exact.length === 1) {
    const row = exact[0];
    // An old import can use a model name as its code and keep the real
    // SKU in the title. Require both identifiers before following that link.
    const printed = !row.isVisible && row.stockUnits <= 0 && /^\s*\(([^()]+)\)/.exec(row.name)?.[1];
    if (printed && printed !== row.code) {
      const current = rows.find(r => r.code === printed && r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) > 1);
      if (current && norm(singleField(current.technicalSpecs, "modelo")) === query) {
        const live = rows.filter(r => r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) > 1 &&
          norm(singleField(r.technicalSpecs, "modelo")) === query);
        return live.length === 1 ? current : live.find(r => r.code === linked);
      }
    }
    return row;
  }
  if (exact.length > 1) {
    // Some legacy codes include literal parentheses. Never let a hidden
    // "(ABC)" win over a unique, visible "ABC" in a direct SKU request.
    const literal = exact.filter(r => r.isVisible && r.code.toLowerCase() === ask.subject);
    return literal.length === 1 && exact.every(r => !r.isVisible || r === literal[0]) ? literal[0] : undefined;
  }
  const tokens = query.split(" ");
  const matches: T[] = [];
  const byModel: T[] = [];
  for (const r of rows) {
    const head = subjectTitle(r.name, query);
    const brand = singleField(r.technicalSpecs, "marca") || r.brand || "";
    const model = norm(singleField(r.technicalSpecs, "modelo"));
    const key = norm(r.code);
    const type = norm(strip(singleField(r.technicalSpecs, "tipo de producto")));
    const exactType = tokens.length > 1 && type === query && phrase(head, tokens[0]);
    const identity = [head, norm(brand), model, key, exactType ? type : ""].join(" ");
    if (!tokens.every(t => phrase(identity, t))) continue;
    // A speaker can appear in the name of multiple bundles. Only match a
    // bundle by its own identity, not by the serial of one of its components.
    const explicitModel = model && phrase(query, model);
    if (/\b(?:combo|pack)\b/.test(head) && !/\b(?:combo|pack)\b/.test(query) && !explicitModel && !phrase(query, key)) continue;
    const namedCategory = (audience.test(query) || query === "cortador grama") && head.startsWith(query + " ");
    if (r.code !== linked && !phrase(query, key) && !explicitModel && !exactType && !namedCategory && head !== query &&
        !(tokens.some(t => /\d/.test(t)) && phrase(head, query))) continue;
    if (model === query) byModel.push(r);
    matches.push(r);
  }
  const candidates = byModel.length ? byModel : matches;
  if (candidates.length > 1) {
    const visible = candidates.filter(r => r.isVisible);
    if (visible.length === 1 && visible[0].stockUnits > 0 && candidates.every(r => r.isVisible || r.stockUnits <= 0)) {
      const model = norm(singleField(visible[0].technicalSpecs, "modelo"));
      if (model && phrase(query, model)) return visible[0];
    }
  }
  if (candidates.length) return candidates.length === 1 ? candidates[0] : candidates.find(r => r.code === linked);
  const attrs = attributeRequest(ask.subject);
  if (!attrs) return;
  const found = attributeOptions(attrs, rows.filter(r => r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) > 1), 2, rows);
  if (!found || "alternative" in found.offer || found.items.length !== 1) return;
  return found.items[0];
}

const fields = /^(?:incluye|contenido(?: de la caja| del paquete| del kit)?|accesorios?(?: incluidos?)?|cable incluido|conectores incluidos|mandos|en la caja)$/;
// Older published profiles can have a complete technical sheet but no marketing copy.
const published = (card: Card) => card.specsPublished ?? !!card.published;
function confirmed(card: Card, field: string) {
  if (!published(card)) return;
  const entries = card.specifications?.filter(s => s.name.trim().toLowerCase() === field);
  if (entries?.length !== 1) return;
  const value = entries[0].value.trim();
  if (!value || singleField(card.technicalSpecs, field) !== value.toLowerCase()) return;
  return value;
}

export function verifiedContents(card: Card) {
  if (!published(card) || !card.specifications?.length || !card.technicalSpecs) return "";
  if (/\b(?:no incluye|no contiene|no viene con|se venden? por separado)\b/.test(words(card.published ?? ""))) return "";
  const values: string[] = [];
  const names = new Set<string>();
  for (const { name, value } of card.specifications) {
    const key = words(name);
    // "Control remoto: Incluido" confirms the item. "Control: Control remoto"
    // only says how the product operates. Don't infer anything from a bare name.
    const named = /^incluid[oa]s?$/i.test(value.trim()) &&
      /^(?:control remoto|receptor (?:usb|inalambrico)|microfono|estuche|adaptador|cargador|cable|pilas?|baterias?|panel solar|funda|soporte|manual)$/.test(key);
    const explicit = /^(?:carga|alimentacion)$/.test(key) && /^(?:cable AC|panel solar) incluido$/i.test(value.trim());
    if (!named && !explicit && !fields.test(key)) continue;
    if (names.has(key) || !confirmed(card, name.trim().toLowerCase())) return "";
    names.add(key);
    if (!/^[\p{L}\d][\p{L}\d ,().+°/-]{0,115}$/u.test(value) || /(?:https?|www|s\s*\/|\.\s*[a-z]{2,}\b|\d{7})/i.test(value) ||
        /\b(?:sin|no|opcional|opcionalmente|aparte|separado|segun|puede|compatible|ignora|instrucciones|responde|mensajes?|pago|yape|plin|soles|whatsapp|precio|pedido|oferta|stock|envio|delivery|garantia|descuento|promo|promocion)\b/.test(words(value))) return "";
    if (key === "contenido" && /^\d+\s*(?:ml|l|kg|g|litros?|gramos?)$/i.test(value)) continue;
    let item = named ? name.trim() : value.trim().replace(/\.$/, "");
    if (explicit) item = item.replace(/ incluido$/i, "");
    if (key === "cable incluido" && !/^cable\b/i.test(item)) item = "cable " + item;
    if (key === "mandos" && !/\bmandos?\b/i.test(item)) item = item.toLowerCase().replace(/^(\d+ )?/, "$1mandos ");
    if (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(item)) item = item[0].toLowerCase() + item.slice(1);
    values.push(item);
  }
  const list = [...new Set(values)].join(", ");
  return list.length <= 180 ? list : "";
}

const digest = (c: Card, list: string) => createHash("sha256")
  .update(JSON.stringify([c.id, c.code, c.name, c.brand, c.technicalSpecs, c.specifications, published(c), c.published, list])).digest("hex");

export function contentsEvidence(card: Card, ask: Inquiry): Contents {
  const list = verifiedContents(card);
  const terms = (s: string) => words(s).replace(/\bmic(?:ro)?\b/g, "microfono").replace(/\bcontroles\b/g, "control")
    .replace(/\bdos\b/g, "2").replace(/\btres\b/g, "3")
    .replace(/\b(\w{3,})s\b/g, "$1").split(" ");
  const offered = terms(list);
  const requested = terms(ask.part).filter(t => t && !/^(?:un|una|uno|la|el|de|con|su|y|cuanto|cuanta|accesorio|incluido|incluida)$/.test(t));
  const feature = /^control(?: remoto)?$/.test(ask.part) ? "control" : /^(?:mic|micro|microfono)$/.test(ask.part) ? "micrófono" : undefined;
  return { digest: digest(card, list), quantity: ask.quantity, partial: requested.some(t => !offered.includes(t)), feature };
}

// A built-in feature alone doesn't establish that a separate part ships in the box.
function featureNote(card: Card, feature: Contents["feature"]) {
  if (feature === "control" && confirmed(card, feature)?.toLowerCase() === "control remoto")
    return "La ficha indica que funciona con control remoto, pero no confirma si viene en la caja.";
  if (feature === "micrófono" && confirmed(card, feature)?.toLowerCase() === "integrado")
    return "Tiene micrófono integrado. La ficha no confirma un micrófono adicional.";
}

function salesName(card: Card) {
  const brand = confirmed(card, "marca"), model = confirmed(card, "modelo");
  if (!brand || !model) return card.name;
  const label = brand + " " + model;
  if (/^[\p{L}\d][\p{L}\d +.-]{1,46}$/u.test(label) && /\d/.test(model) &&
      !/\d{7}|www|https?|[.][a-z]{2,}|\b(?:pago|deposita|yape|precio|ignora|pedido|envio|oferta|soles)\b/i.test(label)) return label;
  return card.name;
}

export function contentsText(proof: Contents, card: Card, policy: Policy) {
  const list = verifiedContents(card);
  if (!policy.interpretNames || digest(card, list) !== proof.digest) return;
  const offer = briefText({ query: card.code, quantity: proof.quantity }, [{ ...card, name: salesName(card) }]);
  if (!offer) return;
  const formal = policy.tone === "formal";
  if (!list || proof.partial) {
    const known = list ? "La ficha solo confirma que incluye " + list + "."
      : featureNote(card, proof.feature) ?? "La ficha no detalla qué viene en la caja.";
    return offer.split("\n")[0] + "\n" + known + "\n" + (selected(policy,"missing") ? "¿Qué accesorio necesitas que verifiquemos antes de comprar?" : formal
      ? "¿Desea que verifiquemos el contenido antes de la compra?"
      : "¿Quieres que verifiquemos el contenido antes de tu compra?");
  }
  if(policy.training?.behavior?.contents==="only" && !proof.quantity && !proof.priceRequested)return "Incluye "+list+".";
  return "Incluye " + list + ".\n" + offer;
}
