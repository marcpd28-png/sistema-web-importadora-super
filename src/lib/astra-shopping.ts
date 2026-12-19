import { photoIntent, photoSubject } from "./astra-photo-request";
import { catalogCode, colors, galleryQuery, normalizeModel } from "./astra-gallery-filter";
import { catalogFamilyKey } from "./catalog-product-family";
import { productQueryTerms, type CatalogIdentity } from "./catalog-query";
import { words, type ShoppingMemory } from "./astra-policy";

type History = { role: string; text: string; shopping?: ShoppingMemory }[];
const use = /\b(casa|oficina|carro|auto|uso personal|personal|trabajo|negocio|exterior|industrial)\b/;
// Measurements following the room describe the space, not the SKU.
// Keep them for the adviser without asserting an unverified coverage area.
const room = /\b(?:sala|habitacion|cuarto|dormitorio|living|ambiente|comedor|terraza|cochera|patio|departamento|oficina)(?: (?:muy )?(?:grande|pequen[ao]|median[ao]|ampli[ao]|chic[oa]|espacios[oa]))?(?: \d{1,3}(?: ?(?:m2|mts2|metros cuadrados|metros|mt2)| \d{1,3}(?: metros)?))?\b/;
const features = /^(?:mesa|torre|techo|pared|pie|mano|control|portatil|inalambrico|bluetooth|recargable|usb|wifi|gaming|gamer|grande|pequeno|mediano|laptop|celular|televisor|tablet|pc|computadora|cable|talla|taman[o]|capacidad|potencia|boombox|flip|charge|partybox|xtreme|clip)(?: |$)/;
const protectedText = /\b(pago|pagos|pague|pedido|pedidos|voucher|reclamo|devolucion|reembolso|deposito|comprobante|transferi|asesor|envios?|entregas?|delivery|garantia|mayor|docena|unidades|horario|direccion|solo texto|no quiero|no busco|sin fotos)\b/;
const reset = /\b(olvida(?:lo)?|otra cosa|cambiando de tema|otro producto|empezar de nuevo|comenzar de nuevo|nueva consulta|ya no quiero)\b/;
const priceQuestion = /^(?:y )?(?:(?:su|el|la|que) )?(?:precio|precio tiene|cuanto cuesta|cuanto vale|cuanto esta|cuanto sale|stock|disponibilidad|hay stock|tienes stock|disponible|tienen stock|que precio tiene|cuanto)(?: por favor)?$/;
const number = (s: string) => Number(s.replace(",", "."));
function budget(text: string, asked: boolean) {
  let max: number | undefined;
  let min: number | undefined;
  let rest = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const range = /\b(?:entre|desde|de)\s*(?:s\/\.?\s*)?(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:y|a|hasta)\s*(?:s\/\.?\s*)?(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:soles)?\b/;
  const cap = /(?:\b(?:menos de|hasta|no mas de|maximo(?: de)?|tope(?: de)?|presupuesto(?: es)?(?: de)?|cuento con|dispongo de|no pase de|no mas)\s*(?:s\/\.?\s*)?|\bs\/\.?\s*)(\d{1,6}(?:[.,]\d{1,2})?)\b\s*(?:soles)?|\b(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:soles|maximo)\b/;
  const interval = range.exec(rest);
  const ceiling = cap.exec(rest);
  if (interval) {
    min = number(interval[1]); max = number(interval[2]);
    rest = rest.replace(range, " ");
  } else if (ceiling) {
    max = number(ceiling[1] ?? ceiling[2]) - (/^menos de/.test(ceiling[0]) ? .01 : 0);
    rest = rest.replace(cap, " ");
  } else if (asked && /^\s*\d{1,6}\s*$/.test(rest)) {
    max = Number(rest); rest = "";
  }
  return { rest, min, max };
}

function combine(value: string, prior: ShoppingMemory | undefined, inventory: CatalogIdentity[]) {
  const mode = photoIntent(value);
  if (mode !== "normal" && !protectedText.test(words(value).replace(/\bsolo texto\b/g, ""))) {
    value = photoSubject(value);
    if (prior && (!value || /^(?:producto|productos|opciones|modelo|modelos|mismo|anteriores|nuevamente|porfavor)$/.test(value))) return { ...prior, follow: true };
  }
  const normalized = words(value);
  if (prior?.next) {
    prior = { ...prior, asked: [...new Set([...(prior.asked ?? []), prior.next])] };
    delete prior.next;
  }
  if (reset.test(normalized)) prior = undefined;
  if (protectedText.test(normalized) || /https?:|\[correo\]|\[enlace\]|\[número\]/i.test(value)) return;
  if (prior && priceQuestion.test(normalized)) return { ...prior, follow: true };
  const code = catalogCode(value, inventory);
  if (code) return { query: code, specific: true, follow: false };
  const { rest, max, min } = budget(value, prior?.asked?.at(-1) === "budget");
  const text = normalizeModel(rest)
    .replace(/^(?:(?:y )?ahora (?:quiero |busco |necesito )?|otro producto |otra cosa |cambiando de tema |nueva consulta )/, "")
    .replace(/\b(?:de la marca|marca|del modelo|modelo)\b/g, " ").trim().replace(/^(?:ahora |y )?(?:no )?(?:mejor |prefiero |mas bien |en realidad |lo quiero |la quiero |es para |seria para |busco uno |seria )/, "");
  if (/\b(no|sin|excepto|menos|hasta|presupuesto|soles|pague)\b/.test(text)) return;
  const terms = productQueryTerms(text).filter(t => !/^(?:lo|la|prefiero|mejor|quisiera|color|presupuesto|seria|maximo|gastar|puedo|mi|es|usar|usar(?:lo|la)|necesito)$/.test(t));
  const direct = galleryQuery(text);
  const color = terms.find(t => colors.test(t));
  const location = room.exec(terms.join(" "))?.[0];
  const purpose = use.exec(terms.join(" "))?.[0];
  const context = location?.startsWith("oficina") ? "oficina" : location ? "casa" : purpose === "personal" ? "uso personal" : purpose === "auto" ? "carro" : purpose;
  const withoutRoom = location ? terms.join(" ").replace(room, " ").trim() : terms.join(" ");
  const detail = withoutRoom.split(/\s+/).filter(t => !colors.test(t) && !use.test(t) &&
    !(purpose === "uso personal" && t === "uso")).join(" ");
  const prefix = /^(?:y )?(?:(?:el|la|los|las|uno|una|quiero|quiero el|quiero la) )?(?:para |de |en |con |del |que tenga |que sea )/.test(text);
  const explicitBrand = /^(?:y )?(?:de (?:la )?)?marca /.test(normalized);
  const branded = prior && detail && !catalogFamilyKey(detail) && (explicitBrand || inventory.some(r => r.brand && normalizeModel(r.brand) === detail) ||
    /^[a-z]+\d+[a-z0-9]*$/.test(detail) && !inventory.some(r => normalizeModel(r.code) === detail));
  const qualification = !detail && !!(color || context || max !== undefined);
  const continuing = prior && (qualification || (detail && (prefix || branded ||
    (features.test(detail) && (!catalogFamilyKey(detail) || /\b(boombox|partybox)\b/.test(detail))) ||
    /^\d+ (?:pulgadas|cm|gb|mah|kg|litros)$/.test(detail) || /^\d+w$/.test(detail))));
  if (prior && continuing) {
    const next = { ...prior };
    if (context) {
      next.use = context;
      if (context !== "casa") delete next.room;
    }
    if (location) next.room = location;
    if (color) next.color = color;
    if (max !== undefined) {
      next.max = max;
      if (min === undefined) delete next.min;
      else next.min = min;
    }
    if (detail) {
      if (branded && inventory.some(r => r.brand && normalizeModel(r.brand) === detail)) {
        const brands = new Set(inventory.map(r => r.brand && normalizeModel(r.brand)).filter(Boolean));
        next.query = next.query.split(" ").filter(t => !brands.has(t)).join(" ");
      }
      if (/\b(laptop|computadora|celular|tablet|pc)\b/.test(detail) && prefix) {
        delete next.use; delete next.room;
      }
      if (/\b(mano|cuello|sombrero)\b/.test(detail) && /\bventilador(?:es)?\b/.test(next.query)) {
        next.use = "uso personal";
        delete next.room;
      }
      const group = /\b(mesa|torre|techo|pie|pared|mano)\b/;
      const old = next.query.split(" ").filter(t => !(group.test(detail) && group.test(t)));
      next.query = [...new Set([...old, ...detail.split(" ")])].join(" ");
      next.specific = true;
    }
    return { ...next, follow: true };
  }
  if (!direct || qualification) return;
  if (prior && direct === prior.query && !reset.test(normalized)) {
    return { ...prior, ...(color ? { color } : {}), ...(max !== undefined ? { max } : {}), follow: true };
  }
  // A newly named product starts its own search. Keep official shelf names intact.
  const fullShelf = context && [...new Set(inventory.map(r => r.category))].some(name => name && galleryQuery(name) === direct);
  const contextual = !!context && !fullShelf && (!!location || /\bpara\b/.test(text) || context === "casa" || context === "oficina");
  const identity = contextual && location ? direct.replace(room, " ").replace(/\s+/g, " ").trim() : direct;
  const query = identity.split(" ").filter(t => !(contextual && (use.test(t) ||
    (purpose === "uso personal" && t === "uso"))) && !colors.test(t)).join(" ");
  if (!query) return;
  const memory: ShoppingMemory = { query };
  if (contextual) memory.use = context;
  if (location && contextual) memory.room = location;
  if (color) memory.color = color;
  if (max !== undefined) memory.max = max;
  if (min !== undefined) memory.min = min;
  if (/\d|\b(boombox|partybox|flip|charge|xtreme|clip)\b/.test(query)) memory.specific = true;
  return { ...memory, follow: false };
}

export function shoppingSearch(message: string, recent: History, inventory: CatalogIdentity[]) {
  let last: ShoppingMemory | undefined;
  for (const turn of recent) {
    if (turn.role !== "user") continue;
    if (turn.shopping?.query) { last = turn.shopping; continue; }
    const text = words(turn.text);
    if (reset.test(text) || /^(?:el cliente compartio|ya no quiero|cancelar|olvidalo)/.test(text)) { last = undefined; continue; }
    if (/^(?:si|ok|dale|gracias|muchas gracias|perfecto|hola|bien|por favor)$/.test(text) || protectedText.test(text) ||
      /^ya (?:vi|tengo|recibi|me (?:mandaste|enviaste)) (?:las? )?(fotos?|imagenes)/.test(text)) continue;
    const parsed = combine(turn.text, last, inventory);
    if (parsed) last = parsed;
  }
  const parsed = combine(message, last, inventory);
  if (!parsed) return;
  const { follow, ...memory } = parsed;
  const fans = /\b(ventilador(?:es)?|fans?)\b/.test(memory.query);
  const explicit = memory.use && (fans || ["carro", "industrial"].includes(memory.use));
  const query = [memory.query, explicit ? memory.use : "", memory.color].filter(Boolean).join(" ");
  return { query, memory, follow };
}

export function withinBudget(value: number, search?: ShoppingMemory) {
  return search?.max === undefined || (value > 1 && value <= search.max && value >= (search.min ?? 0));
}
