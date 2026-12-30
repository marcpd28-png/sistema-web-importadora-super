import { selected } from "./astra-options";
import { attributeLabel, catalogFanTypes, hasType, mounts, powerOf, singleField, type Attributes, type Difference } from "./astra-attribute-search";
import { catalogFilter, catalogRequest, matchesFilter, searchLink } from "./astra-catalog-search";
import { catalogFamilyKey } from "./catalog-product-family";
import type { CatalogIdentity } from "./catalog-query";
import { galleryQuery, gallerySelection } from "./astra-gallery-filter";
import { words, type Policy } from "./astra-policy";
import { offerQuantity } from "./astra-requests";
import { modelVariant } from "./astra-model-inquiry";
import { getPublicProductName } from "./product-name";
import { publicLabel } from "./astra-product-quote";
import { priceForQuantity } from "./astra-question";
import { windowMs } from "./astra-sales-context";
import type { Turn } from "./whatsapp-draft";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import { photoOptionLead, type PhotoOption } from "./astra-photo-options";
import { matchesPreference, type Preference } from "./astra-customer-preferences";
import { cartonPrompt } from "./astra-commerce";

// Parse only the whole inquiry. Never discard an unrecognized brand, model,
// service question, quantity, budget or condition to get a broader match.
const intro = /^(?:(?:quiero|quisiera|necesito|deseo|busco|me interesa|me interesan|tendra[n]?|tienes?|tienen|venden|manejan|hay|me muestra[s]?|me da[s]?|cuentan con|que modelos de|que|cuanto (?:esta[n]?|cuesta[n]?)|precios?|de|del|los|las|el|la|un|una|unos|unas|ver) )+/;
const ending = / (?:precios?|tienes?|tienen|venden|hay|disponibles?|cuanto (?:esta[n]?|cuesta[n]?))$/;
const cheap = /\b(?:(?:de (?:los|las) )?mas )?(?:barat[oa]s?|economic[oa]s?)$/;
const fan = /^ventilador(?:es)?\b/;
const mount = /^(?:(?:para|de|del|en|con|tipo) )?(?:(?:la|el) )?(pared|muro|techo|pedestal|pie|piso|torre|mesa|escritorio|mano|carro|auto|industrial(?:es)?|portatil(?:es)?|recargables?|control(?: remoto)?|luz)(?: (?:con )?(luz|control(?: remoto)?))?$/;
const detail = /^(?:bluetooth|inalambric[oa]s?|con (?:microfonos?|luces|cable)|recargables?|portatil(?:es)?|de (?:vincha|diadema|seguridad|vigilancia|aire|mano|agua|mesa|pared)|para (?:ninos|ninas|carro|karaoke)|karaoke|gamer|led|wifi|solar(?:es)?|inteligentes?)$/;
type Inquiry = { query: string; types?: string[]; quantity?:number; cheap: boolean; clarify?: boolean; party?: boolean; max?: number; catalog?: boolean; delivery?: boolean };
type Fact = "speed" | "power" | "runtime" | "fanDiameter";
type Fulfillment = "shipping" | "pickup";
export type ShortOffer = {
  filter?: string;
  preference?: Preference;
  carton?: boolean;
  destination?: string;
  photoOption?: PhotoOption;
  explainedAlternative?: boolean;
  confirmPhoto?: boolean;
  printed?: string;
  delivery?: boolean;
  catalog?: boolean;
  sizeUnverified?: boolean;
  fulfillment?: Fulfillment;
  wholesale?: boolean;
  chosenPower?: number;
  chosenVariant?: string;
  attributes?: Attributes;
  difference?: Difference;
  fact?: Fact;
  query?: string; missing?: string[]; alternative?: boolean; clarify?: boolean; quantity?: number; max?: number;
  mounts?: { code: string; type: string }[];
};
const quantityQuestion = "¿Cuántas unidades te gustaría llevar?";
const shipQuantity = "¿Cuántas unidades deseas para envío?";
const confirmPhotoQuestion = "¿Es este el modelo que buscas?";
const photoOptionQuestion = "¿Te sirve este modelo?";
const deliveryQuestion = "¿Prefieres envío o recojo en tienda?";
export const alternativeQuestion = "¿Te sirve esta opción?";
export const choiceQuestion = "¿Cuál te interesa para tu pedido?";

function fanType(value: string) {
  const match = mount.exec(value.replace(fan, "").trim());
  if (!match) return;
  const type = match[1].replace(/^muro$/, "pared").replace(/^pie$/, "pedestal")
    .replace(/^escritorio$/, "mesa").replace(/^auto$/, "carro").replace(/^industriales$/, "industrial")
    .replace(/^portatiles$/, "portatil").replace(/^recargables$/, "recargable");
  return [type, match[2]].filter(Boolean).join(" con ");
}

export function briefInquiry(q: string, previous?: string): Inquiry | undefined {
  const fans=/^(?:(?:quiero|necesito|deseo|cotizar|precio de|busco) )?([1-9]\d?) ventiladores? (?:de )?(techo|pared|pedestal|mesa|torre)$/.exec(q);
  if(fans)return {query:"ventilador "+fans[2],types:[fans[2]],quantity:Number(fans[1]),cheap:false};
  const scope = catalogRequest(q);
  if (scope?.filter) return { query: scope.filter, cheap: false, catalog: true, max: scope.max };
  const delivery = / (?:lo |la )?quiero con (?:delivery|envio)$/.exec(q);
  if (delivery) {
    const request = interest(q.slice(0, delivery.index), previous);
    if (request && !request.clarify && !request.catalog) return { ...request, delivery: true };
    return;
  }
  const price = / hasta (?:s )?([1-9]\d{0,4})(?: soles)?$/.exec(q);
  if (!price) return interest(q, previous);
  const request = interest(q.slice(0, price.index), previous);
  if (request && !request.clarify) return { ...request, max: Number(price[1]) };
}

function interest(q: string, previous?: string): Inquiry | undefined {
  if (!q || q.length > 130) return;
  const catalog = /^(?:(?:quiero|quisiera|deseo|necesito|me podrias? (?:mandar|enviar)|enviame|mandame) )?(?:informacion y )?(?:(?:su|tu|el) )?catalogo (?:de|del) (.+)$/.exec(q);
  if (catalog) {
    const name = catalog[1].replace(/^(?:los|las|la|el) /, "");
    if (name === "ecoflow") return { query: name, catalog: true, cheap: false };
    if (!catalogFamilyKey(name) || name.includes(" ")) return;
    const request = interest(name);
    if (request && !request.clarify) return { ...request, catalog: true };
    return;
  }
  const subject = q.replace(/^(?:y |mejor |ahora |consulta |estoy buscando |estoy en busca de )/, "").replace(intro, "")
    .replace(/^(?:info(?:rmacion)? (?:sobre|de|del) )/, "").replace(/^(?:su|sus|tu|tus|los|las|el|la) /, "").replace(ending, "");
  const economy = cheap.test(subject);
  const text = subject.replace(cheap, "").trim();
  if (/^(?:proyector )?hy ?300 pro$/.test(text)) return { query: "proyector hy300 pro", cheap: economy };
  if (/^(?:como (?:un |el )?)?(?:parlante )?boombox ?4$/.test(text)) return { query: "boombox 4", cheap: economy };
  if (/\d/.test(q)) return;
  if (/^(?:rablets?|tables)$/.test(text)) return { query: "tablets", cheap: economy };
  if (/^consolas? de (?:video ?)?juegos?$/.test(text)) return { query: "consola juegos", cheap: economy };
  if (/^robots?(?: inteligentes?| de compania)?$/.test(text)) return { query: "robot", cheap: economy };
  if (/^(?:gorros?|sombreros?) (?:con )?ventilador$/.test(text)) return { query: "sombrero ventilador", cheap: economy };
  if (/^masajeador(?:es)? (?:de|para) pies$/.test(text)) return { query: "masajeador pies", cheap: economy };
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
  if (/^(?:reloj(?:es)? (?:inteligentes?|(?:digital(?:es)? )?smart)|smart ?watch(?:es)?)$/.test(text)) return { query: "smartwatch", cheap: economy };
  const qualified = detail.test(text) && previous && /\b(?:audifonos?|auriculares?)\b/.test(previous)
    ? "audifonos " + text : text;
  const [noun, ...rest] = qualified.split(" ");
  const family = catalogFamilyKey(noun);
  if (!family || (!rest.length && family === "camera")) return;
  if (["adult", "accessory", "fan", "robot"].includes(family) || (rest.length && !detail.test(rest.join(" ")))) return;
  const query = galleryQuery(qualified);
  if (query && catalogFamilyKey(query) === family) return { query, cheap: economy };
}

export function inFilter(row: { name: string; brand?: string | null; category?: string | null; technicalSpecs?: string | null }, filter: string) {
  const name = getPublicProductName(row.name);
  return !/\b(?:duplicado|regalo|obsequio|repuesto)\b/.test(words(name)) &&
    matchesFilter({ name, brand: row.brand, category: row.category, fanTypes: catalogFanTypes(name, row.technicalSpecs) }, filter);
}

export function briefOptions<T extends CatalogIdentity>(request: Inquiry, available: T[], limit: number) {
  const offer: ShortOffer = { query: request.query, max: request.max, ...(request.catalog ? { catalog: true } : {}),
    ...(request.delivery ? { delivery: true } : {}) };
  if (request.clarify) return { offer: { clarify: true }, items: [] as T[] };
  const filter = request.catalog && catalogFilter(request.query);
  if (filter) {
    const items = available.filter(r => inFilter(r, filter) && !r.code.endsWith(".") &&
        (!request.max || Number(r.unitPrice) <= request.max))
      .sort((a, b) => Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code))
      .slice(0, Math.min(limit, 2));
    if (!items.length && limit > 0 && filter.startsWith("ventilador de ")) {
      const type = filter.slice("ventilador de ".length);
      const other = available.filter(r => !r.code.endsWith(".") && inFilter(r, "ventilador") &&
          (!request.max || Number(r.unitPrice) <= request.max) &&
          /\b(?:torre|pedestal|de mesa|de techo|de pared)\b/.test(words(r.name)) &&
          !hasType(r.name, type, r.technicalSpecs))
        .sort((a, b) => Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code))[0];
      if (other) return {
        offer: { ...offer, query: "ventilador", filter: "ventilador", missing: [type], alternative: true },
        items: [other],
      };
    }
    return { offer: { ...offer, filter }, items };
  }
  const query = request.types ? "ventilador" : request.query;
  const selection = gallerySelection(query, available);
  if (selection.query !== query || !selection.rows.length) return;
  const ids = new Set(selection.rows.map(r => r.id));
  const rows = available.filter(r => ids.has(r.id) && !/\b(?:duplicado|regalo|obsequio|repuesto)\b/.test(words(r.name)) &&
    !r.code.endsWith(".") && (request.max === undefined || Number(r.unitPrice) <= request.max)).sort((a, b) =>
    Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code));
  const count = Math.min(limit, request.cheap ? 1 : 2);
  if(request.quantity && request.types?.length===1){
    const type=request.types[0];
    const item=rows.find(r=>r.stockUnits>=request.quantity! && hasType(r.name,type,r.technicalSpecs));
    if(!item || count<1)return;
    return {items:[item],offer:{query:item.code,quantity:request.quantity,mounts:[{code:item.code,type}]}};
  }
  if (!request.types) {
    const items = rows.filter(r => {
      const name = words(getPublicProductName(r.name));
      if (/\b(?:sin|no)\b/.test(name)) return false;
      if (query === "robot") return /^(?:sq )?(?:mini )?robot inteligente\b/.test(name);
      if (query === "boombox 4") return /\bboombox ?4\b/.test(name) && !/\bmini\b/.test(name);
      if (query === "proyector hy300 pro") return /\bhy ?300 pro\b/.test(name) && !/\b(?:combo|pack|consola|kit)\b/.test(name);
      if (query === "ecoflow") return /\becoflow\b/.test(name);
      return !request.party || /\b(?:partybox|fiestas?)\b/.test(name);
    }).slice(0, count);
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

// Parentheses delimit the printed code. A few imported SKUs contain
// parentheses themselves. Keep the original key in the catalog and evidence.
export function offerCode(code: string) {
  return /[()]/.test(code) ? code.replace(/[()]+/g, " ").replace(/\s+/g, " ").trim() : code;
}

export function offeredItem<T extends { code: string; isVisible: boolean; stockUnits: number }>(code: string, rows: T[]) {
  const key = offerCode(code).toUpperCase();
  if (!key) return;
  const matches = rows.filter(r => offerCode(r.code).toUpperCase() === key);
  if (matches.length === 1) return matches[0];
  // A legacy import may have kept "(BT23)" as a different, archived SKU.
  // Never substitute another live variant, even if only its case differs.
  const literal = matches.find(r => r.code === code && r.isVisible && r.stockUnits > 0);
  if (literal && matches.every(r => r === literal || (!r.isVisible && r.stockUnits <= 0))) return literal;
}

function printedCard(card: Card) {
  return /[()]/.test(card.code) ? { ...card, code: offerCode(card.code) } : card;
}

function label(card: Card) {
  const name = words(getPublicProductName(card.name));
  if (/\bfoco\b/.test(name) && /\bventilador\b/.test(name) && /\btecho\b/.test(name))
    return "Foco ventilador de techo" + (/\bluz led\b/.test(name) ? " con luz LED" : "") + " (" + card.code + ")";
  const full = publicLabel(card).replace(/^ventilador torre/i, "Ventilador de torre")
    .replace(/\b(?:CON|DE|PARA|DEL)\b/g, m => m.toLowerCase());
  const suffix = " (" + card.code + ")";
  if (full.length > 70) return full.slice(0, 48).trim() + "…" + suffix;
  if (full.endsWith(suffix)) return full;
  const title = full.toLowerCase().endsWith(" " + card.code.toLowerCase()) ? full.slice(0, -card.code.length).trim() : full;
  return title + suffix;
}

// A bare number is a quantity only after Astra asked for it on a single
// verified offer. Never infer this from a buyer's pasted text or an old chat.
function factQuestion(q: string): Fact | undefined {
  const question = q.replace(/^y /, "").replace(/ por favor$/, "");
  if(/^(?:deseo saber |quiero saber )?(?:cuantos centimetros tiene de diametro|cuanto mide el diametro|cual es el diametro|que diametro tiene)(?: (?:del|de ese|ese|el|este) ventilador)?$/.test(question))return "fanDiameter";
  if (/^cuantas velocidades(?: tiene| trae)?$/.test(question)) return "speed";
  if (/^(?:que potencia|cuantos (?:watts|vatios))(?: tiene| trae)?$/.test(question)) return "power";
  if (/^(?:cuanto (?:le )?dura (?:la|su) bateria|que autonomia tiene)$/.test(question)) return "runtime";
}

// The verified offer carries a field selector only. Re-read the published record
// on refresh and reject duplicate, missing, inconsistent or free-form values.
function shortFact(card: Card, fact: Fact) {
  if(fact==="fanDiameter" && card.published && card.technicalSpecs && card.specifications){
    const diameter=singleField(card.technicalSpecs,"diámetro");
    const fields=card.specifications.filter(s=>words(s.name)==="diametro");
    if(fields.length===1 && fields[0].value.toLowerCase()===diameter && /^[1-9]\d{0,2}(?:[.,]\d{1,2})? (?:cm|mm|pulgadas)$/.test(diameter))
      return "El diámetro es de "+diameter;
    return;
  }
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

type Reply = { code: string; compareWith?: string } & Pick<ShortOffer, "quantity" | "fact" | "chosenPower" | "chosenVariant" | "fulfillment" | "wholesale" | "carton" | "destination">;

// A number standing alone may be a menu choice. A delayed return requires
// an explicit quantity, never just a confirmation or an option number.
export function purchaseDetails(messages:string[]){
  if(!messages.length || messages.length>3 || messages.some(m=>!m.trim()||m.length>90||/[-+%$/@<>?¿]|\d[.,]\d/.test(m)))return;
  const text=words(messages.join(" ")).replace(/^(?:entonces |al final |de ese |de esa |mejor )/,"").replace(/ por favor$/,"");
  const match=/^((?:quiero|necesito|deseo|me llevo|voy a llevar|dame|quisiera|serian|llevare) )?([1-9]\d{0,2}|una?|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)( unidades?| piezas?| unds?)?(?: (?:y |con |para )?(envio|delivery|recojo(?: en tienda)?)(?: (?:a |para )?([a-z]+(?: [a-z]+){0,3}))?)?$/.exec(text);
  if(!match || (!match[1] && !match[3]))return;
  const quantity=offerQuantity(match[2]+" unidades");
  const pickup=match[4]?.startsWith("recojo");
  const destination=match[5]?deliveryDestination(match[5]):undefined;
  if(!quantity || (match[5]&&(!destination||pickup)))return;
  return {quantity,destination,fulfillment:!match[4]?undefined:pickup?"pickup" as const:"shipping" as const};
}

export function resumeQuote(turns:Turn[],history:number,count:number):Reply|undefined {
  if(count<1||count>3||count>history||!turns[0])return;
  const at=+turns[0].createdAt;
  const incoming=turns.slice(0,count);
  if(incoming.some(t=>t.direction!=="INBOUND"||t.senderType!=="CUSTOMER"||t.media||t.productContextCode||
    t.unverifiedAttachment||at- +t.createdAt>120000||["deleted","failed"].includes(t.status||"")))return;
  const details=purchaseDetails(incoming.reverse().map(t=>t.content));
  if(!details)return;
  const prior=turns.slice(count,history+1);
  for(let i=0;i<prior.length;i+=2){
    const bot=prior[i],question=prior[i+1];
    if(at- +bot.createdAt>86400000||at< +bot.createdAt||bot.direction!=="OUTBOUND"||
      !bot.astraReply||["deleted","failed"].includes(bot.status||""))return;
    const text=bot.content.trim();
    if(/\b(pedido|pago|abono|yape|plin|transferencia|comprobante|agente|reclamo|garantia|cajon|cancelar|agotado|alternativa|sin stock|opcion|opciones)\b/.test(words(text)))return;
    if(text.includes("S/")){
      const codes=[...text.matchAll(/\(([A-Z0-9_-]{2,36})\)\s*(?:a |· )?S\/\s*\d/g)];
      if(codes.length!==1||!/\d/.test(codes[0][1])||!/\b(unidad|unidades|cantidad)\b/.test(words(text))||
        (question?.direction==="OUTBOUND" && question.content.includes("S/")))return;
      return {code:codes[0][1],...details};
    }
    if(!question||question.direction!=="INBOUND"||question.senderType!=="CUSTOMER"||question.media||
      ["deleted","failed"].includes(question.status||"")||
      !/^(?:hola|buenas tardes|buenos dias|gracias|su direccion|donde estan|donde quedan|cual es su direccion|que horario tienen|horario|a que hora abren|hacen envios|envian a provincia|hacen envios a provincia)$/.test(words(question.content)))return;
  }
}

export function ordinalOption(q: string) {
  if (/^(?:el |la )?(?:primer[oa]|primer modelo|primera opcion|opcion (?:1|uno|una))$/.test(q)) return 0;
  if (/^(?:el |la )?(?:segund[oa](?: modelo| opcion)?|opcion (?:2|dos))$/.test(q)) return 1;
}

function chooseOffer(q: string, raw: string, text: string, codes: string[]): Reply | undefined {
  if (new Set(codes).size !== codes.length || /\d[.,]\d|[-−+%$\/]/.test(raw)) return;
  if (codes.length === 2 && /^(?:(?:cual es|cual sale|quiero|prefiero|me interesa) )?(?:el |la )?mas (?:barat[oa]|economic[oa])(?: de (?:los|las) dos)?$/.test(q))
    return { code: codes[0], compareWith: codes[1] };
  // A number before "del" counts units. A number after "de" can be a
  // wattage, but only when it identifies one of the two printed options.
  const order = /^(.+?) (?:del|de la) (.+)$/.exec(q);
  const quantity = order ? offerQuantity(order[1]) : undefined;
  if (order && !quantity) return;
  const choice = (order?.[2] ?? q).replace(/^(?:quiero|prefiero|dame|me interesa) /, "");
  const variant = modelVariant(choice);
  if (variant) {
    const lines = text.split("\n").filter(line => line.includes(") a S/"));
    const matches = lines.map((line, i) => words(line.split("(" + codes[i] + ") a S/")[0]).split(" ").includes(variant));
    if (lines.length !== codes.length || matches.filter(Boolean).length !== 1) return;
    return { code: codes[matches.indexOf(true)], quantity, chosenVariant: variant };
  }
  const family = /^(?:el |la )?(?:alexa )?(?:echo )?(pop|dot|emo|looi|loona|ebo se|enfriador|buho|dragon|galaxia|rainbow|escritorio|torre)$/.exec(choice.replace(/^(el |la )?de (torre|escritorio)$/, "$2"));
  if (family) {
    const names = text.split("\n").filter(line => line.includes(") a S/")).map(line => words(line.split(") a S/")[0]));
    const matches = names.map(name => new RegExp("\\b" + family[1] + (family[1] === "emo" ? " ?[12]?" : "") + "\\b").test(name));
    if (names.length !== codes.length || matches.filter(Boolean).length !== 1) return;
    return { code: codes[matches.indexOf(true)], quantity };
  }
  const index = codes.length === 3 && /^(?:el |la )?(?:tercer[oa]|tercer modelo|tercera opcion|opcion (?:3|tres))$/.test(choice)
    ? 2 : ordinalOption(choice);
  if (index !== undefined) return quantity ? { code: codes[index], quantity } : { code: codes[index] };
  const memory = /^(?:(?:el|la) )?(?:de )?([1-9]\d{0,3})\s*gb$/.exec(choice);
  if (memory) {
    const lines = text.split("\n").filter(line => line.includes(") a S/"));
    const matches = lines.map(line => [...words(line.split(") a S/")[0]).matchAll(/\b(\d+)\s*gb\b/g)]
      .some(m => m[1] === memory[1]));
    if (lines.length !== codes.length || matches.filter(Boolean).length !== 1) return;
    return { code: codes[matches.indexOf(true)], quantity };
  }
  const watts = /^(?:el |la )?(?:de )?([1-9]\d{0,3})\s*(w|watts?|vatios?)?$/.exec(choice);
  if (!watts) return;
  const power = Number(watts[1]);
  const lines = text.split("\n").filter(line => line.includes(") a S/"));
  const powers = lines.map(name => powerOf({ name, brand: null }));
  if (lines.length !== codes.length || powers.filter(w => w === power).length !== 1) return;
  if (!watts[2] && (!choice.includes("de ") || powers.includes(undefined) ||
    lines.some(line => Number(line.split(") a S/").pop()?.replace(/,/g, "").replace(/(?: por unidad)?\.$/, "")) === power))) return;
  return { code: codes[powers.indexOf(power)], chosenPower: power, ...(quantity ? { quantity } : {}) };
}

// A generated quote contains a code and a quantity. Never reuse its old
// price or available stock, even when the customer only changes delivery.
const quoted = /^(?:Incluye [^\n]+\.\n)?[^\n]+ \(([^()\n]{1,64})\) · ([1-9]\d{0,2}) unidad(?:es)? a S\/ [\d,.]+ c\/u\. Total S\/ [\d,.]+\.$/;
const shippingQuote = /^[^\n]+ \(([^()\n]{1,64})\) · ([1-9]\d{0,2}) unidad(?:es)? a S\/ [\d,.]+ c\/u\. Subtotal S\/ [\d,.]+\.\nEnvío(?: a [\p{L} ]+)? por cotizar\. ¿En qué distrito(?: o ciudad)? (?:lo recibirías|desea recibirlo)\?(?:\n(?:Elige la cantidad y pulsa|Elija la cantidad y pulse) «Añadir al carrito» en https:\/\/tiendavirtualsuper\.com\/producto\/[a-z0-9-]{1,120})?$/u;
const remaining = /^[^\n]+ \(([^()\n]{1,64})\)\. Solo quedan? ([1-9]\d{0,2}) unidad(?:es)?\. ¿Te sirve esa cantidad\?$/;
const accepted = /^(?:si|dale|me sirve|si me sirve|lo quiero|de acuerdo)$/;
// Retain only a recognized region. Never repeat a street address or presume
// coverage, freight cost, delivery time or a payment.
const districts = ["Ancón", "Ate", "Barranco", "Breña", "Carabayllo", "Chaclacayo", "Chorrillos", "Cieneguilla",
  "Comas", "El Agustino", "Independencia", "Jesús María", "La Molina", "La Victoria", "Lince", "Los Olivos",
  "Lurigancho", "Lurín", "Magdalena del Mar", "Miraflores", "Pachacámac", "Pucusana", "Pueblo Libre",
  "Puente Piedra", "Punta Hermosa", "Punta Negra", "Rímac", "San Bartolo", "San Borja", "San Isidro",
  "San Juan de Lurigancho", "San Juan de Miraflores", "San Luis", "San Martín de Porres", "San Miguel",
  "Santa Anita", "Santa María del Mar", "Santa Rosa", "Santiago de Surco", "Surquillo", "Villa El Salvador",
  "Villa María del Triunfo", "Cercado de Lima"];
const destinations = [...districts, "Amazonas", "Áncash", "Apurímac", "Arequipa", "Ayacucho", "Cajamarca", "Callao",
  "Cusco", "Huancavelica", "Huánuco", "Ica", "Junín", "La Libertad", "Lambayeque", "Lima", "Loreto",
  "Madre de Dios", "Moquegua", "Pasco", "Piura", "Puno", "San Martín", "Tacna", "Tumbes", "Ucayali",
  "Chiclayo", "Trujillo", "Huancayo", "Chimbote", "Iquitos", "Tarapoto", "Juliaca"];
export function deliveryDestination(place: string) {
  return destinations.find(city => words(city) === place.replace(/^cuzco$/, "cusco"));
}

// A question about coverage is not a delivery selection or an order change.
export function provinceQuestion(q:string) {
  const match=/^(?:y )?(?:(?:asen|hacen|realizan|tienen) envios?|envian|despachan) (?:a|para) ([a-z]+(?: [a-z]+){0,2})$/.exec(q);
  if(!match)return;
  const city=deliveryDestination(match[1].replace(/^arequip$/,"arequipa"));
  if(!city || districts.includes(city) || city==="Lima" || city==="Callao")return;
  return city;
}
function quantityReply(code: string, q: string, raw: string, prior?: number): Reply | undefined {
  if (!q || /[-−+%$\/]|\d[.,]\d/.test(raw)) return;
  if (prior) {
    const destination = deliveryDestination(q);
    if (destination) return { code, quantity: prior, destination, fulfillment: "shipping" };
  }
  const region = /(?:^| )(?:(?:con )?(?:envio|delivery) )?(?:a|al|para el|para) ([a-z]+(?: [a-z]+){0,3})$/.exec(q);
  if (region) {
    const destination = deliveryDestination(region[1]);
    const request = q.slice(0, region.index).replace(/^(?:me gustaria |quisiera |quiero |deseo )?(?:pedir|comprar|llevar) /, "");
    const quantity = request ? offerQuantity(request) : prior;
    if (destination && quantity) return { code, quantity, destination, fulfillment: "shipping" };
  }
  const mode = /(?:^| )(?:(?:para|con|por|prefiero|quiero|y) )?(?:el )?(envio|delivery|recojo(?: en (?:la )?tienda)?|recoger en (?:la )?tienda|lo recojo(?: en (?:la )?tienda)?)$/.exec(q);
  const fulfillment = mode && (/^(?:envio|delivery)$/.test(mode[1]) ? "shipping" : "pickup");
  const request = mode ? q.slice(0, mode.index) : q;
  // An isolated "2" after a choice of shipping or pickup is ambiguous.
  if (prior && !mode && /^[a-z0-9]+$/.test(request)) return;
  const quantity = request ? offerQuantity(request) : prior;
  if (quantity) return fulfillment ? { code, quantity, fulfillment } : { code, quantity };
}

export function offerReply(q: string, turns: Turn[], history: number): Reply | undefined {
  const fan=/^([a-z]{1,5}\d{2,6}) (?:es un ventilador(?: de techo)? )?(.+)$/.exec(q);
  if(fan && factQuestion(fan[2])==="fanDiameter")return {code:fan[1].toUpperCase(),fact:"fanDiameter"};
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
    const shipping = shippingQuote.exec(text.replace(
      /\n(?:Selecciona la cantidad y envía|Seleccione la cantidad y envíe) (?:tu|su) pedido en https:\/\/tiendavirtualsuper\.com\/catalogo\?buscar=%23[A-Z][A-Z0-9_-]{1,39}$/, ""));
    if (shipping) {
      const reply = quantityReply(shipping[1], q, turns[0].content, Number(shipping[2]));
      return reply?.destination ? reply : undefined;
    }
    if (text.endsWith("\n" + deliveryQuestion)) {
      const quote = quoted.exec(text.slice(0, -deliveryQuestion.length - 1));
      if (!quote) return;
      return quantityReply(quote[1], q, turns[0].content, Number(quote[2]));
    }
    const limited = remaining.exec(text);
    if(limited && fact)return {code:limited[1],fact};
    if (limited) return accepted.test(q) ? { code: limited[1], quantity: Number(limited[2]) }
      : quantityReply(limited[1], q, turns[0].content);
    const codes = [...text.matchAll(/\(([^()\n]{1,64})\) a S\/\s*[\d.,]+(?: por unidad)?\.\s*$/gm)].map(m => m[1]);
    if (!codes.length || codes.length !== (text.match(/ a S\//g) ?? []).length) return;
    if ((codes.length === 2 || codes.length === 3) && text.endsWith(choiceQuestion))
      return chooseOffer(q, turns[0].content, text, codes);
    if (codes.length === 1 && (text.endsWith(confirmPhotoQuestion) || text.endsWith(photoOptionQuestion) ||
        text.endsWith("\n¿Es el modelo que buscas?"))) {
      if (accepted.test(q) || /^(?:si )?(?:ese|esa|este|esta) (?:deseo|quiero|me interesa)$/.test(q))
        return { code: codes[0] };
      return q.startsWith("si ") ? quantityReply(codes[0], q, turns[0].content) : undefined;
    }
    if (codes.length === 1 && text.includes("\nComo alternativa tengo en stock ") &&
        (text.endsWith(alternativeQuestion) || text.endsWith("\n¿Te gustaría conocer más sobre esta opción?")) &&
        /^(?:y )?(?:este|esta|ese|esa)(?: (?:q|que) precio(?: tiene)?| cuanto (?:esta|cuesta))$/.test(q))
      return { code: codes[0] };
    if (codes.length === 1 && text.endsWith(shipQuantity)) {
      const reply = quantityReply(codes[0], q, turns[0].content);
      return reply && { ...reply, fulfillment: reply.fulfillment ?? "shipping" };
    }
    // Older Astra photo quotes ended with this question. Keep the same
    // single, trusted, recent item requirement as today's offers.
    if (codes.length !== 1 || !(text.endsWith(quantityQuestion) || text.endsWith(alternativeQuestion) ||
        text.endsWith("\n¿Cuántas unidades necesitas?"))) return;
    if (fact && text.endsWith(quantityQuestion)) return { code: codes[0], fact };
    if (text.endsWith(quantityQuestion) && /^(?:y )?(?:(?:el )?precio|cuanto (?:sale|cuesta|esta)) (?:por |la |el |de la |del )(?:caja|cajon)(?: cerrad[oa])?$/.test(q))
      return { code: codes[0], carton: true };
    if (/^(?:me interesa(?: este producto)?|este deseo|como (?:lo )?compro|como hago (?:mi|el) pedido|lo quiero comprar|me lo llevo)$/.test(q) || accepted.test(q)) return { code: codes[0] };
    if (/^(?:(?:esta |es |muy ){0,2}car[oa]|hay descuento|mejor precio|ultimo precio|a cuanto me lo dejas|precio (?:por |al )?mayor y menor)$/.test(q)) return {code:codes[0],wholesale:true};
    if (/^(?:y )?(?:(?:cuanto (?:es|esta|sale|cuesta)|precio|a como) )?(?:al por mayor|por mayor|al mayor|mayorista)$/.test(q))
      return { code: codes[0], wholesale: true };
    return quantityReply(codes[0], q, turns[0].content);
  }
}

export function briefText(offer: ShortOffer, cards: Card[], policy?: Policy) {
  if (offer.preference && (!cards.length || cards.some(c => !matchesPreference(offer.preference!, c)))) return;
  if (offer.carton) {
    const c = cards[0];
    if (cards.length !== 1 || c.code !== offer.query || !(c.stockUnits > 0 && c.unitPriceValue > 1)) return;
    return cartonPrompt(policy);
  }
  if (offer.photoOption) {
    const card = cards[0];
    if (cards.length !== 1 || card.code !== offer.query || card.stockUnits < 1 || card.unitPriceValue <= 1 ||
        offer.quantity || offer.wholesale || offer.fulfillment || card.artwork?.conflict) return;
    const lead = photoOptionLead(offer.photoOption, card);
    if (!lead) return;
    const text = lead + "\n" + label(card) + " a " + card.unitPrice + ".\n" + photoOptionQuestion;
    return text.length <= 300 ? text : undefined;
  }
  if (offer.chosenPower && (cards.length !== 1 || powerOf(cards[0]) !== offer.chosenPower)) return;
  if (offer.chosenVariant && (cards.length !== 1 ||
      !words(getPublicProductName(cards[0].name)).split(" ").includes(offer.chosenVariant))) return;
  if (offer.fact) {
    if (cards.length !== 1 || cards[0].code !== offer.query || cards[0].unitPriceValue <= 1 || cards[0].stockUnits < 1) return;
    const line = shortFact(cards[0], offer.fact);
    if(offer.fact==="fanDiameter"){
      const card=cards[0];
      if(!/\bventilador\b/.test(words(card.name)) || card.artwork?.conflict)return;
      return label(printedCard(card))+". "+(line?line+". ¿Te sirve esa medida?":
        "No tengo confirmado el diámetro. ¿Qué espacio tienes disponible? Puedo buscarte un modelo con la medida publicada.");
    }
    if (!line) return;
    return line + ".\n" + label(printedCard(cards[0])) + " a " + cards[0].unitPrice + ".\n" + quantityQuestion;
  }
  if (offer.clarify) return "¿Qué producto buscas para instalar ahí?";
  const max = offer.max;
  if (max && cards.some(c => c.unitPriceValue > max)) return;
  if (max && !cards.length && offer.catalog && offer.filter && !offer.attributes) {
    if (policy?.catalog==="advisor" || offer.filter!==offer.query || catalogFilter(offer.filter)!==offer.filter ||
        !Number.isInteger(max) || max<1 || max>99999) return;
    return "No tengo opciones confirmadas de "+offer.filter+" hasta S/ "+max+
      ". ¿Te gustaría conocer el precio más bajo disponible?\nCatálogo general · "+catalogPortalUrl;
  }
  if (offer.attributes && !cards.length) {
    if (offer.max) return "No tengo esa combinación confirmada dentro de tu presupuesto. ¿Te muestro otra opción en ese rango?";
    if(selected(policy,"power"))return "No tengo confirmada esa combinación. ¿Puedo buscar otra marca con la misma potencia?";
    return "No tengo confirmada esa combinación. ¿Te serviría otra potencia o prefieres mantenerla y ver otra marca?";
  }
  if (offer.max && !cards.length) return "No tengo esa opción confirmada dentro de tu presupuesto. ¿Qué otro modelo te serviría?";
  const describe = (card: Card) => {
    const c = printedCard(card);
    return offer.attributes ? attributeLabel(c, offer.attributes, offer.difference, label(c)) : label(c);
  };
  if (offer.quantity || offer.wholesale || offer.fulfillment) {
    if (cards.length !== 1 || (!offer.attributes && offer.query !== cards[0].code) || cards[0].stockUnits < 1 ||
        cards[0].unitPriceValue <= 1 || policy?.interpretNames === false) return;
    const card = cards[0], q = offer.quantity;
    const mount=offer.mounts?.[0];
    if(mount && (mount.code!==card.code || card.artwork?.conflict ||
      !/^(techo|pared|pedestal|mesa|torre)$/.test(mount.type) || !hasType(card.name,mount.type,card.technicalSpecs)))return;
    // Only price and quantity are verified for an existing quote whose
    // artwork conflicts with its title. Do not repeat the disputed title.
    const name = card.artwork?.conflict
      ? "Falta verificar la presentación antes de cerrar el pedido. Producto (" + offerCode(card.code) + ")"
      : describe(card);
    if (!name) return;
    if (offer.wholesale && !q && !offer.fulfillment)
      return (offer.preference === "humidifier" ? "Con humidificador integrado.\n" : "") +
        name + " a " + card.unitPrice + ".\n" + priceForQuantity(card, 1).terms.trim() + "\n" + quantityQuestion;
    if (!q || !Number.isInteger(q) || q < 1 || q > 999 || offer.wholesale) return;
    const stock = card.stockUnits === 1 ? "Solo queda 1 unidad." : "Solo quedan " + card.stockUnits + " unidades.";
    if (q > card.stockUnits) return name + ". " + stock + " ¿Te sirve esa cantidad?";
    const price = priceForQuantity(card, q);
    const line = (mount?"Ventilador de "+mount.type+".\n":"")+name + " · " + q + (q === 1 ? " unidad" : " unidades") + " a " + price.unit + " c/u.";
    const formal = policy?.tone === "formal";
    // The shop still lets the buyer confirm the quantity and submit the cart.
    // Build the link only from the freshly loaded product, never from chat text.
    const canLink = policy?.catalog !== "advisor" && card.imageUrl && !card.artwork?.conflict &&
      card.slug && /^[a-z0-9][a-z0-9-]{0,119}$/.test(card.slug);
    const selection = canLink && searchLink("#" + card.code);
    const cart = selection
      ? (formal ? "\nSeleccione la cantidad y envíe su pedido en " : "\nSelecciona la cantidad y envía tu pedido en ") +
        catalogPortalUrl + selection
      : canLink ? (formal ? "\nElija la cantidad y pulse «Añadir al carrito» en " : "\nElige la cantidad y pulsa «Añadir al carrito» en ") +
        "https://tiendavirtualsuper.com/producto/" + card.slug : "";
    if (offer.fulfillment === "shipping") {
      if (offer.destination) {
        if (!destinations.includes(offer.destination)) return;
        if (districts.includes(offer.destination)) return line + " Subtotal " + price.total +
          ".\nEnvío a " + offer.destination + " por cotizar. " +
          (policy?.shipping || (cart ? "Para continuar con el pedido, sigue este enlace." : "¿Deseas continuar con el pedido?")) + cart;
        const ask = formal ? "¿En qué distrito desea recibirlo?" : "¿En qué distrito lo recibirías?";
        return line + " Subtotal " + price.total + ".\nEnvío a " + offer.destination + " por cotizar. " +
          (policy?.shipping || ask) + cart;
      }
      const ask = formal ? "¿En qué distrito o ciudad desea recibirlo?" : "¿En qué distrito o ciudad lo recibirías?";
      return line + " Subtotal " + price.total + ".\n" + (policy?.shipping || "Envío por cotizar. " + ask) + cart;
    }
    if (offer.fulfillment === "pickup") {
      const ask = formal ? "¿Qué día desea recogerlo en tienda?" : "¿Qué día te gustaría recogerlo en tienda?";
      return line + " Total " + price.total + ".\n" + (policy?.location ? policy.location + "\n" : "") + ask + cart;
    }
    return line + " Total " + price.total + ".\n" + deliveryQuestion;
  }
  const lines: string[] = [];
  if (offer.preference === "wallCooler")
    lines.push(offer.alternative ? "No tengo confirmado el portátil. Este 2 en 1 se instala en la pared." : "Este 2 en 1 se instala en la pared.");
  if (offer.preference === "humidifier") lines.push("Con humidificador integrado.");
  if (offer.printed) {
    if (cards.length !== 1 || /^\s*\(([^()]+)\)/.exec(cards[0].name)?.[1].toUpperCase() !== offer.printed) return;
    lines.push("El código " + offer.printed + " corresponde a este producto.");
  }
  if (offer.catalog) {
    if (policy?.catalog === "advisor") return;
    const filter = offer.filter;
    if (filter && (catalogFilter(filter) !== filter || filter !== offer.query ||
        cards.some(card => !inFilter(card, filter) || card.stockUnits < 1 || card.unitPriceValue <= 1))) return;
    if (filter && !cards.length)
      return "No encontré modelos disponibles con ese filtro. Puedes ver el catálogo general aquí\n" +
        catalogPortalUrl + "\n¿Te muestro una alternativa?";
    const selected = offer.attributes && cards.length ? cards.map(c => "#" + c.code).join(" ") : filter;
    const search = selected && searchLink(selected, offer.max);
    if (selected && !search) return;
    const heading = offer.alternative ? "Otros ventiladores con precios" : "Catálogo digital con precios";
    lines.push(search ? heading + "\n" + catalogPortalUrl + search
      : "Catálogo completo " + catalogPortalUrl);
  }
  if (offer.query === "robot") lines.push("Si buscas un robot de compañía, te ofrezco lo siguiente.");
  if (offer.sizeUnverified) lines.push("No tengo confirmado cuál es el más pequeño.");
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
    const name = describe(card);
    if (!name) return;
    const text = mounting + name + " a " + card.unitPrice + ".";
    if (offer.difference) {
      lines.push(offer.difference === "watts"
        ? "No tengo confirmado el de " + offer.attributes?.watts + " W. Te propongo esta alternativa."
        : "No tengo confirmada esa marca. Te ofrezco otra opción.");
      lines.push(text);
      continue;
    }
    lines.push(offer.alternative && !offer.preference && !offer.explainedAlternative ?
      "Como alternativa tengo un " + text[0].toLowerCase() + text.slice(1) : text);
  }
  if (offer.confirmPhoto) {
    if (cards.length !== 1 || offer.quantity) return;
    lines.push(confirmPhotoQuestion);
  } else if (offer.delivery) {
    if (cards.length !== 1 || offer.alternative) return;
    lines.push(policy?.shipping || "Costo y cobertura del envío por confirmar.", shipQuantity);
  } else lines.push(!cards.length ? "¿Te serviría otro tipo de ventilador?" :
    offer.alternative ? alternativeQuestion : cards.length === 1 ? quantityQuestion : choiceQuestion);
  const body = lines.join("\n");
  return body.length <= (offer.catalog ? 400 : 300) ? body : undefined;
}
