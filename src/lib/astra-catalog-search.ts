import { isCatalogKeyword } from "./catalog-intent";
import { catalogFamilyKey, matchesCatalogProductFamily } from "./catalog-product-family";

// Shared by the inbox and the public catalog. Never put a free-form message,
// model number, address or customer name in a link.
const spellings = [
  [/\b(?:(?:bentilador|ventlador|ventildor|ventiador|ventiladr|ventiladro|ventiladdor|ventiladpr)(?:es|ez)?|ventiladore?z)\b/g, "ventilador"],
  [/\b(?:parlantez|parlntes?|paralantes?|parlantse)\b/g, "parlante"],
  [/\b(?:audfinos?|audifnos?|audifonz|audifons?|audifonoz|audifonosz|audiphonos?)\b/g, "audifono"],
  [/\b(?:telebisor|televsor|televior|televisro)(?:es)?\b/g, "televisor"],
  [/\b(?:proyetor|proyctor|prollector)(?:es)?\b/g, "proyector"],
] as const;

export function productSpelling(text: string) {
  for (const [pattern, replacement] of spellings) text = text.replace(pattern, replacement);
  return text;
}

export function catalogSpelling(text: string) {
  return text.replace(/\b(?:ctalogos?|cata logos?|catalogus?|catlagoo|katlogo)\b/g, "catalogo")
    .replace(/\b[ck]a[a-z]{4,9}\b/g, word =>
      /^(?:catalogos?|catalog|kat[a-z]+go|[ck]a[tr][a-z]*[lg][a-z]*[go]s?)$/.test(word) &&
      isCatalogKeyword(word) ? "catalogo" : word);
}

export const jblSpeakers = "parlante jbl";

export function savedGalleryFilter(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || !("galleryFilter" in metadata)) return;
  const value = metadata.galleryFilter;
  if (typeof value === "string" && (value === jblSpeakers || parseGalleryScope(value))) return value;
}

// Only these whole words are product attributes. Never stem a brand or SKU.
export function galleryAttribute(word: string) {
  if (/^(?:grandes?|pequen[oa]s?|median[oa]s?|inalambric[oa]s?|recargables?)$/.test(word)) return word.replace(/s$/, "");
  if (/^(?:portatil|industrial)(?:es)?$/.test(word)) return word.replace(/es$/, "");
}

export function parseGalleryScope(value?: string) {
  if (!value || value.length > 160) return;
  const match = /^(tipo|categoria|marca|atributo)\|([a-z0-9]+(?: [a-z0-9]+)*)\|([a-z0-9]+(?: [a-z0-9]+)*|)$/.exec(value);
  if (!match || (match[1] === "marca" && match[3])) return;
  if (match[1] === "atributo") {
    const attribute = galleryAttribute(match[3]);
    if (attribute) return {kind:match[1], topic:match[2], brand:"", attribute};
    return;
  }
  return {kind:match[1], topic:match[2], brand:match[3]};
}

const filters = [
  jblSpeakers,
  "ventilador", "parlante", "audifono", "televisor", "proyector", "robot", "robot inteligente", "tablet", "juguete",
  "camara", "reloj", "smartwatch", "teclado", "mouse", "drone", "consola", "celular", "laptop",
  "microfono", "cargador", "licuadora", "impresora", "freidora", "aspiradora", "hervidor", "cafetera",
  "batidora", "masajeador", "taladro", "scooter", "monitor", "linterna", "lampara", "foco", "piscina",
  "powerbank", "alexa", "ecoflow", "silla gamer", "tablet para ninos", "foco ventilador",
  "ventilador de techo", "ventilador de pared", "ventilador de mesa", "ventilador de pedestal",
];
const aliases = new Map<string, string>();
for (const term of filters) {
  aliases.set(term, term);
  if (!term.includes(" ") && term !== "ecoflow") aliases.set(term + (/[rj]$/.test(term) ? "es" : "s"), term);
}

export function catalogFilter(input: string) {
  const clean = productSpelling(input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim())
    .replace(/^(?:parlantes? (?:de (?:la )?marca |marca )?jbl|jbl parlantes?)$/, jblSpeakers)
    .replace(/^robots? inteligentes?$/, "robot inteligente")
    .replace(/^ventiladores? (?:de )?/, "ventilador de ").replace(/^ventilador (techo|pared|mesa|pedestal)$/, "ventilador de $1")
    .replace(/^focos? (?:con )?ventilador(?:es)?$/, "foco ventilador")
    .replace(/^sillas? gamers?$/, "silla gamer").replace(/^tablets? (?:para ninos?|kids)$/, "tablet para ninos")
    .replace(/^(?:tvs?|television)$/, "televisor").replace(/^dron$/, "drone").replace(/^auricular(?:es)?$/, "audifono");
  return aliases.get(clean);
}

// The URL and the editable search box share a small vocabulary. A model
// selection contains only codes reloaded from the public inventory.
export function catalogQuery(input: string) {
  const q = input.trim().toLowerCase();
  const budget = / hasta (?:s\/? )?([1-9]\d{0,4})(?: soles)?$/.exec(q);
  const name = budget ? q.slice(0, budget.index) : q;
  const filter = catalogFilter(name);
  const max = budget ? Number(budget[1]) : undefined;
  if (filter) return { filter, max, label: filter + (max ? " hasta S/ " + max : "") };
  if (/^#[a-z][a-z0-9_-]{1,39}(?: #[a-z][a-z0-9_-]{1,39})?$/.test(name)) {
    const codes = name.toUpperCase().slice(1).split(" #");
    if (codes.every(code => /\d/.test(code)))
      return { codes, max, label: "#" + codes.join(" #") + (max ? " hasta S/ " + max : "") };
  }
}

export function searchLink(filter: string, max?: number) {
  const search = catalogQuery(filter + (max === undefined ? "" : " hasta " + max));
  return search ? "?buscar=" + encodeURIComponent(search.label) : undefined;
}

// Preserve the full subject for attribute matching. Never take a substring
// of an unknown brand, exclusion, wattage or budget as a category.
export function catalogRequest(q: string): { general?: boolean; filter?: string; max?: number; subject?: string } | undefined {
  if (!q.includes("catalogo") || q.length > 160) return;
  const s = q.replace(/^(?:o |favor |por favor )/, "").replace(/^m /, "me ").replace(/^me podra /, "me puede ")
    .replace(/^quisiera saber a el /, "").replace(/^((?:su |tu )?catalogo) por favor busco /, "$1 de ")
    .replace(/^(?:quisiera |quiero )?informacion y /, "");
  const match = /^(?:(?:(?:me |nos )?(?:(?:puedes?|pueden|podrias?|podrian) )?(?:dar(?:me)?|enviar(?:me)?|enviame|envia[sn]?|mandar(?:me)?|mandame|manda[sn]?|pasar(?:me)?|pasame|pasa[sn]?|brindar(?:me)?|compartir(?:me)?|compartes?|comparteme)|quiero|necesito|deseo|puedo|quisiera|solicito|tienen?|tienes|tendran?|hay) )?(?:ver )?(?:(?:el|tu|su|un) )?catalogo(?: (.+))?$/.exec(s);
  if (!match) return;
  const tail = match[1]?.replace(/^(?:en )?pdf(?: |$)/, "").replace(/ (?:en )?pdf$/, "");
  if (!tail || /^(?:de productos|completo|general|virtual|digital|actualizado|con precios|y sus precios|tendra(?: mejor)?)$/.test(tail))
    return { general: true } as const;
  const subject = tail.replace(/^(?:de |d e |del |d )?(?:(?:sus|los|las|la|el) )?/, "");
  const selection = catalogQuery(subject);
  if (selection?.filter) return { filter: selection.filter, max: selection.max };
  if (/^(?:focos? )?ventilador(?:es)?\b/.test(subject) && /\b\d{1,4} *(?:w|wats|watts?)\b/.test(subject))
    return { subject };
}

export function matchesFilter(product: { name: string; brand?: string | null; category?: string | null; fanTypes?: string[]; stock?: number }, filter: string) {
  const name = product.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (filter === jblSpeakers) {
    const identity = name.split(/\b(?:para|compatible|tipo|estilo|imitacion|replica)\b/)[0];
    const family = catalogFamilyKey(identity, "name");
    return (product.stock === undefined || product.stock > 0) &&
      (!family || family === "speaker") &&
      matchesCatalogProductFamily(product, "parlante") &&
      (product.brand?.trim().toLowerCase() === "jbl" || /\bjbl\b/.test(identity));
  }
  if (filter === "robot inteligente") return /^(?:sq )?(?:mini )?robot inteligente\b/.test(name.trim());
  if (filter === "ecoflow") return /\becoflow\b/.test(name);
  if (filter === "silla gamer") return /\bsilla[s]?\b.*\bgam(?:er|ing)\b/.test(name);
  if (filter === "piscina") return /\bpiscinas?\b/.test(name) && !/\b(?:para|filtro|bomba|funda|cobertor)\b.*\bpiscina/.test(name);
  if (filter.includes("ventilador")) {
    if (!/\bventilador(?:es)?\b/.test(name) || /\b(?:laptop|notebook|repuesto|soporte|helice|calefactor|tipo ventilador)\b/.test(name) ||
        !matchesCatalogProductFamily(product, "ventilador")) return false;
    if (filter === "foco ventilador") return /\bfocos?\b/.test(name);
    if (filter === "ventilador") return true;
    const mount = filter.slice("ventilador de ".length);
    return product.fanTypes ? product.fanTypes.includes(mount) : (" " + name + " ").includes(" " + mount + " ");
  }
  if (!matchesCatalogProductFamily(product, filter)) return false;
  if (filter === "tablet para ninos") return /\b(?:kids|infantil|ninos?|ninas?)\b/.test(name);
  if (["linterna", "lampara", "foco", "smartwatch"].includes(filter)) return name.includes(filter);
  return !!catalogFamilyKey(filter);
}

// A reply to a question is never a brand, even if a product name contains it.
export const conversationalReply = (q: string) =>
  /^(?:s+i+|si si|si claro|claro que si|claro|no|ok+|okey|okay|ya|dale|listo|perfecto|correcto|asi es|de acuerdo|gracias|hola|bien|ese|esa|este|esta|[1-9]\d{0,2}(?: unidad(?:es)?| unds?| uds?| piezas?)?)(?: por favor| porfa| gracias)*$/.test(q);

// Only a whole shopping topic can open a filtered gallery. A SKU, attribute,
// payment, price question or delivery instruction must keep its own flow.
export function webBrowseSubject(message: string) {
  if (message.length > 160 || /[<>@:/]/.test(message)) return;
  const q = catalogSpelling(productSpelling(message.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()))
    .replace(/^(?:(?:hola+|buen dia|buenos dias|buenas tardes|buenas noches|buenas|por favor) )+/, "")
    .replace(/(?: (?:por favor|porfa|gracias))+$/, "");
  if (conversationalReply(q) || /\b(?:pdf|precio\w*|cotiz\w*|stock|pago|pedido|cuesta\w*)\b/.test(q)) return;
  const subject = q.replace(/^(?:(?:quiero|quisiera|deseo|necesito|puedo|me gustaria) )?(?:(?:ver|comprar|busco|buscando|muestrame|ensen[aá]me|mandame|enviame|pasame|tienen?|tienes|hay) )?/, "")
    .replace(/^(?:(?:el|tu|su|un) )?(?:catalogo|fotos?|imagenes|opciones|modelos|categoria)(?: de| del)? /,"")
    .replace(/^(?:los|las|un|una|el|la) /,"").replace(/ (?:disponibles?|en venta)$/,"");
  return subject.replace(/^(?:catalogo|categoria|fotos?|imagenes|modelos|opciones)(?: de| del)? /,"");
}

export function webBrowseFilter(message: string) {
  const subject = webBrowseSubject(message);
  if (!subject) return;
  const scope = catalogRequest(message.toLowerCase());
  return catalogFilter(subject) ?? (scope?.max ? undefined : scope?.filter);
}

export const webPreviewSize = 5;

// Interpret only our own category URL. Never open links from generated text.
export function webGalleryTopic(raw: string, text: string, codes: string[]) {
  const filter = webBrowseFilter(raw);
  if (!filter || !codes.length || codes.length > webPreviewSize) return;
  const url="https://tiendavirtualsuper.com/catalogo"+searchLink(filter);
  if (text===url) return { filter, complete: true };
  const body=text.replace(/^Catálogo digital con precios\n/, "").replace(url+"\n", "");
  if (/https?:|(?:pago|abono|envío|asesor|comprobante|reserva|transferencia|subtotal|agotado|devolución|depósito|no tengo|no hay|por confirmar)\b|×/i.test(body)) return;
  if (!codes.every(code => body.includes("("+code+")") || body.includes(code+" ·"))) return;
  if (!/S\/|por unidad|¿Cuál (?:te interesa|prefieres)|Responde con el número/i.test(body)) return;
  return { filter, complete: false };
}
