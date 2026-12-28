import type {Prisma as IdentityPrisma} from "@prisma/client";
import { customerSpelling } from "./astra-spelling";
import { prisma } from "./prisma";
import { matchesCatalogProductFamily } from "./catalog-product-family";

const FILLER = new Set(`a al algo alguna alguno algun busco busca buscando como con cual cuanto cuesta cuestan de del el en es esta estan este esto hay habra habran la las los me mi para por precio precios producto productos opcion opciones otro otra otros otras mas adicional adicionales q que quiero quisiera deseo necesito saber consultar consulta informacion sobre un una unos unas ver vi tiene tienen tienes tendra tendran favor porfavor xfavor hola ola buenos buenas buen dia dias tardes noches muy gracias saludo saludos puede puedes pueden podria podrias podria dar darme brindar brindarme enviar enviarme mandame mandar pasame pasar mostrar mostrarme muestrame su sus tu ustedes catalogo catalogos catalog catalogo completo general virtual tienda web online pagina link enlace donde acceder entrar stock disponible disponibles disponibilidad costo vale vale cuanto estan ustedes estimado estimada amigo amiga porfa porfis modelo modelos todos todas electrico electrica electricos electricas`.split(/\s+/));
const GROUPS = [
  ["carro", "carros", "auto", "autos", "vehiculo", "vehiculos"],
  ["laptop", "laptops", "notebook", "notebooks"],
  ["robot", "robots"], ["dron", "drone", "drones"],
  ["cargador", "cargadores", "charger", "chargers"],
  ["adaptador", "adaptadores"], ["hervidor", "hervidores"],
  ["reloj", "relojes"],
  ["microfono", "microfonos", "microphone", "microphones", "mic"],
  ["televisor", "televisores", "television", "televisiones", "tv", "tvs"],
  ["celular", "celulares", "telefono", "telefonos", "smartphone", "smartphones"],
  ["tablet", "tablets"],
  ["parlante", "parlantes", "altavoz", "altavoces", "speaker", "speakers"],
  ["audifono", "audifonos", "auricular", "auriculares", "headset"],
  ["teclado", "teclados", "keyboard"], ["mouse", "mause", "raton"],
  ["repetidor", "repetidores", "extensor", "extensores", "extender"],
  ["pantalla", "pantallas", "monitor", "monitores"],
  ["proyector", "proyectores"], ["scooter", "scoter", "scuter", "patineta"],
  ["alexa", "alexas", "echo"], ["maquina", "maquinas"],
  ["ventilador", "ventiladores", "fan", "fans"],
  // Natural Spanish requests often name the action ("hacer masajes") rather
  // than the catalog noun. They remain a single, grounded product family.
  ["masajeador", "masajeadores", "masaje", "masajes", "massage", "massager"],
  ["raqueta", "raquetas"],
  ["electrico", "electrica", "electricos", "electricas"],
  ["mosquito", "mosquitos", "zancudo", "zancudos", "antimosquitos", "insecto", "insectos"],
];
// Connecting words describe the relationship between purchases, not a
// catalog constraint. In particular, "también" starts a second product line;
// keeping it here would turn that line into an impossible AND search.
for (const word of ["y", "si", "estoy", "tambien", "ademas", "hacer", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "recomiendas", "recomienda", "recomendame", "presupuesto", "soles", "sol", "veo", "mandas", "unidad", "unidades"]) FILLER.add(word);
// Service questions often accompany an otherwise precise product request.
// They must not become catalog constraints: “¿hacen delivery del cooler
// Glacier?” still needs to find the cooler, then answer delivery separately.
for (const word of ["delivery", "envio", "envios", "entrega", "entregas", "despacho", "despachos", "provincia", "provincias", "agencia", "agencias", "hacen", "hace", "realizan", "realiza", "interesado", "interesada", "interesados", "interesadas", "confirmar", "confirman", "cobertura", "costo", "costos", "zona", "zonas", "pedido", "pedidos", "messenger", "contacto", "horario", "hora", "comprar", "compra", "pago", "pagos", "cotizacion", "cotizar"]) FILLER.add(word);
for (const word of ["comprar", "compra", "cotizar", "cotizacion"]) FILLER.add(word);
for (const word of ["todavia", "aun", "venta", "venden", "vende", "vender", "siguen", "sigue", "actualmente"]) FILLER.add(word);
for (const word of ["electrico", "electrica", "electricos", "electricas"]) FILLER.delete(word);
const CORRECTIONS: Record<string, string> = {
  maquinade: "maquina", televidosres: "televisores", televiores: "televisores", televisore: "televisores", televisorres: "televisores",
  selular: "celular", selulares: "celulares", parlnte: "parlante", parlates: "parlantes",
  repedidor: "repetidor", repetdor: "repetidor", repetidorw: "repetidor", wfi: "wifi",
  audiphono: "audifono", audiphonos: "audifonos", aurikular: "auricular", teklado: "teclado", teklados: "teclados",
  blutut: "bluetooth", bluetoo: "bluetooth", smar: "smart", wach: "watch", cavle: "cable",
  raquete: "raqueta", raquetes: "raquetas", sancudo: "zancudo", sancudos: "zancudos",
};

const MEASUREMENT_UNITS = ["pulgadas", "gb", "tb", "mb", "mah", "hz", "mm", "cm", "kg"] as const;
type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number];
const MEASUREMENT_UNIT_SET = new Set<string>(MEASUREMENT_UNITS);
// Generic heads communicate that the customer wants a product, but are not a
// product constraint when another identity term is present. Keeping this
// grammar generic lets "equipo para ...", "máquina de ..." and "aparato de
// ..." work for catalog families not known when this code was written.
const GENERIC_PRODUCT_HEADS = new Set(["maquina", "maquinas", "equipo", "equipos", "aparato", "aparatos", "dispositivo", "dispositivos"]);

export function normalizeProductQuery(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(?:mata\s*|anti\s*|anto)(?:mosquitos?|[sz]ancudos?)\b/g, "antimosquitos")
    .replace(/\bfoco+s?\s+(?:con\s+)?camaras?\b/g, "foco camara")
    // Keep the portable-charger family precise: this only canonicalizes the
    // complete phrases, so an ordinary wall charger is never treated as a
    // power bank.
    .replace(/\b(?:power\s*bank(?:s)?|cargador(?:es)?\s+porta(?:til|il)(?:es)?|bateria(?:s)?\s+(?:externa(?:s)?|porta(?:til|il)(?:es)?))\b/g, "powerbank")
    // Customers commonly type "whats" for watts. Keep wattage attached to
    // its number so both "20 whats" and catalog values such as "20 W" match.
    .replace(/(\d+(?:[.,]\d+)?)\s*(?:watts?|whats?|w)\b/g, "$1w")
    .replace(/(\d+(?:[.,]\d+)?)\s*(?:["″]|pulg(?:adas?)?\b|inch(?:es)?\b)/g, "$1 pulgadas ")
    .replace(/(\d+(?:[.,]\d+)?)\s*(gb|tb|mb|mah|hz|mm|cm|kg)\b/g, "$1 $2")
    .replace(/range extender/g, "extensor").replace(/wi[ -]fi/g, "wifi").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Keep model numbers and every meaningful constraint; never turn unknown
 * product words into a best-effort unrelated recommendation. */
export function productQueryTerms(value: string) {
  return [...new Set(normalizeProductQuery(value).split(/\s+/).map(word => CORRECTIONS[word] ?? word)
    .filter(word => word && !FILLER.has(word) && (word.length > 1 || /^\d$/.test(word))))];
}

export function productTermAlternatives(term: string) {
  const group = GROUPS.find(values => values.includes(term));
  if (group) return group[0] === "celular" ? [...group, "iphone"] : group;
  return term.endsWith("s") && term.length > 4 ? [term, term.slice(0, -1)] : [term];
}

function termPattern(term: string) {
  return `(^|[^a-z0-9])(${productTermAlternatives(term).join("|")})($|[^a-z0-9])`;
}
const ACCESSORIES = "funda|fundas|protector|protectores|soporte|soportes|control|controles|cargador|cargadores|cable|cables|adaptador|adaptadores|box|stick|cooler|holder|aro|microfono|tripode|audifono|audifonos|auricular|auriculares|dado";
function needsMainDevice(terms: string[]) {
  return terms.some(term => ["televisor", "celular", "tablet", "iphone"].some(family => productTermAlternatives(family).includes(term))) &&
    !terms.some(term => new RegExp(`^(${ACCESSORIES})$`).test(term));
}

// A category is useful context, but cannot turn a stand or walkie-talkie
// into a speaker. Explicit accessory searches remain available.
function speakerIdentityTerm(terms: string[]) {
  if (terms.some(term => /^(tripode|tripodes|soporte|soportes|funda|fundas|cable|cables|bateria|baterias|battery|batteries)$/.test(term))) return undefined;
  return terms.find(term => productTermAlternatives("parlante").includes(term));
}
const SPEAKER_ACCESSORIES = "tripode|tripodes|soporte|soportes|funda|fundas|cable|cables|bateria|baterias|battery|batteries";
// PartyBox and soundbar are speaker product families even though their names
// do not always contain the generic word "parlante". Keep their identity
// narrow: an accessory merely compatible with one must not enter a speaker
// catalog.
const SPEAKER_VARIANTS = "partybox|soundbar";
const SPEAKER_VARIANT_ACCESSORIES = `${SPEAKER_ACCESSORIES}|microfono|microfonos|mic`;

/**
 * A customer asking for a fan catalogue expects the whole related family,
 * not only rows whose technical description happens to use the same plural.
 * The identity deliberately comes from the product name/category, never a
 * specification: that keeps an unrelated device with a cooling fan out while
 * retaining real fans, coolers, and supports that belong in this catalogue.
 */
const FAN_IDENTITY = "ventilador|ventiladores|fan|fans|cooler|coolers";

function fanIdentityTerm(terms: string[]) {
  return terms.find((term) => productTermAlternatives("ventilador").includes(term));
}

function isFanCatalogProduct(product: { name: string; category?: string | null }) {
  const identity = normalizeProductQuery([product.name, product.category].filter(Boolean).join(" "));
  return new RegExp(`(^| )(${FAN_IDENTITY})( |$)`).test(identity);
}

export type CatalogPresentationGroup = {
  key: string;
  label: string;
  order: number;
};

/**
 * A fan catalogue is intentionally broad. Every matching sellable item is
 * retained, then presented in a useful order so customers can distinguish a
 * regular fan from a car, laptop, cellular, or light/heater variant.
 */
export function catalogPresentationGroup(
  product: { name: string; category?: string | null },
  terms: string[],
): CatalogPresentationGroup | null {
  if (!fanIdentityTerm(terms)) return null;

  const name = normalizeProductQuery(product.name);
  const category = normalizeProductQuery(product.category ?? "");
  const text = `${name} ${category}`.trim();
  // The product name is the more reliable grouping source. Some old ERP
  // categories are broad (for example, a laptop stand filed under cellular
  // accessories), so do not let that override the explicit name.
  if (/\b(?:laptop|notebook)\b/.test(name)) {
    return { key: "fan-laptop", label: "VENTILADORES Y COOLERS PARA LAPTOP", order: 3 };
  }
  if (/\b(?:celular|telefono)\b/.test(name)) {
    return { key: "fan-cellular", label: "VENTILADORES Y COOLERS PARA CELULAR", order: 4 };
  }
  if (/\b(?:laptop|notebook|soporte)\b/.test(text)) {
    return { key: "fan-laptop", label: "VENTILADORES Y COOLERS PARA LAPTOP", order: 3 };
  }
  if (/\b(?:celular|telefono)\b/.test(text)) {
    return { key: "fan-cellular", label: "VENTILADORES Y COOLERS PARA CELULAR", order: 4 };
  }
  if (/\b(?:foco|bombillo|lampara|calefactor)\b/.test(text)) {
    return { key: "fan-light-heater", label: "FOCOS Y CALEFACTORES CON VENTILADOR", order: 5 };
  }
  if (/\b(?:auto|carro|vehiculo)\b/.test(text)) {
    return { key: "fan-auto", label: "VENTILADORES PARA AUTO", order: 2 };
  }
  if (/\b(?:mesa|escritorio|desktop|mini|portatil|mano|flexible)\b/.test(text)) {
    return { key: "fan-portable", label: "VENTILADORES DE MESA Y PORTÁTILES", order: 1 };
  }
  if (/\b(?:cooler|coolers)\b/.test(text)) {
    return { key: "fan-cooler", label: "COOLERS Y VENTILADORES", order: 3 };
  }
  return { key: "fan-general", label: "VENTILADORES GENERALES", order: 0 };
}

export function matchesProductQuery(product: { name: string; code?: string; externalCode?: string | null; brand?: string | null; category?: string | null; description?: string | null; technicalSpecs?: string | null }, query: string) {
  if (!matchesCatalogProductFamily(product, normalizeProductQuery(query))) return false;
  const rawTerms = productQueryTerms(query);
  // Preserve generic heads in a query for explanations and catalog labels,
  // but do not require them of a row when a more specific identity exists.
  // This is grammar-wide, not tied to a product family.
  const withoutGenericHeads = rawTerms.filter((term) => !GENERIC_PRODUCT_HEADS.has(term));
  const terms = withoutGenericHeads.length ? withoutGenericHeads : rawTerms;
  // Matching the verified descriptive fields is intentional: the catalog
  // contains products whose user-facing identity lives in a description or
  // structured technical attribute rather than the abbreviated ERP title.
  const text = normalizeProductQuery([product.name, product.code, product.externalCode, product.brand, product.category, product.description, product.technicalSpecs].filter(Boolean).join(" "));
  // A rechargeable insect racket is an electric racket even when the ERP
  // title omits "eléctrica". Never extend this to sports rackets or lamps.
  const electricInsectRacket = /\braquetas?\b/.test(text) &&
    /\b(?:antimosquitos|mosquitos?|insectos?|zancudos?)\b/.test(text) &&
    /\b(?:recargables?|electric[oa]s?)\b/.test(text);
  // Dimensions/capacities are paired constraints: 32 GB is not a 32-inch screen.
  const measurements = normalizeProductQuery(query).matchAll(/\b(\d+(?: \d+)?) (pulgadas|gb|tb|mb|mah|hz|mm|cm|kg)\b/g);
  for (const measurement of measurements) {
    if (!new RegExp(`\\b${measurement[1]} ${measurement[2]}\\b`).test(text)) return false;
  }
  const speaker = speakerIdentityTerm(terms);
  const fan = fanIdentityTerm(terms);
  let isSpeakerProduct = false;
  if (speaker) {
    const name = normalizeProductQuery(product.name).split(" para ")[0];
    const explicitSpeaker = new RegExp(termPattern(speaker)).test(name);
    const speakerVariant = new RegExp(`(^| )(${SPEAKER_VARIANTS})( |$)`).test(name);
    const accessoryPattern = explicitSpeaker ? SPEAKER_ACCESSORIES : SPEAKER_VARIANT_ACCESSORIES;
    if ((!explicitSpeaker && !speakerVariant) || new RegExp(`(^| )(${accessoryPattern})( |$)`).test(name)) return false;
    isSpeakerProduct = true;
  }
  // Unlike the narrower conversational product cards, a fan catalogue is
  // purposely inclusive of coolers and supports. They are grouped in the PDF
  // so customers can see what type of fan product each result represents.
  const isFanProduct = fan ? isFanCatalogProduct(product) : false;
  if (fan && !isFanProduct) return false;
  // A phone/tablet query normally requires the device itself. A fan/cooler
  // query is deliberately different: "ventilador para celular" should keep
  // the verified cooler rather than be treated as a phone accessory mismatch.
  const requiresMainDevice = needsMainDevice(terms) && !fan;
  if (requiresMainDevice && new RegExp(`(^| )(${ACCESSORIES})( |$)`).test(normalizeProductQuery(product.name))) return false;
  if (requiresMainDevice) {
    if (/accesorio/.test(normalizeProductQuery(product.category ?? ""))) return false;
    const device = terms.find(term => ["televisor", "celular", "tablet", "iphone"].some(family => productTermAlternatives(family).includes(term)))!;
    if (!new RegExp(termPattern(device)).test(normalizeProductQuery(product.name).split(" para ")[0])) return false;
  }
  return terms.length > 0 && terms.every(term =>
    electricInsectRacket && productTermAlternatives("electrico").includes(term)
      ? true
      : speaker && productTermAlternatives("parlante").includes(term)
      ? isSpeakerProduct
      : fan && productTermAlternatives("ventilador").includes(term)
        ? isFanProduct
      : new RegExp(termPattern(term)).test(text),
  );
}

export type CatalogIdentity = {
  localImageUrl?: string | null;
  id: string; name: string; code: string; externalCode: string | null;
  brand: string | null; category: string | null; description?: string | null; technicalSpecs?: string | null;
  isVisible: boolean; stockUnits: number; unitPrice: unknown;
};

export type CatalogSearchInference =
  | { kind: "none" }
  | { kind: "resolved"; query: string; interpretation: string }
  | {
    kind: "clarification";
    interpretations: string[];
    candidates: Array<{ code: string; name: string }>;
    crossFamily: boolean;
  };

type CatalogMeasurement = {
  value: string;
  unit: MeasurementUnit;
};

const DEVICE_FAMILIES = [
  { key: "televisor", label: "televisor", terms: ["televisor", "televisores", "television", "televisiones", "tv", "tvs"] },
  { key: "monitor", label: "monitor", terms: ["monitor", "monitores"] },
  { key: "pantalla", label: "pantalla", terms: ["pantalla", "pantallas"] },
  { key: "proyector", label: "proyector", terms: ["proyector", "proyectores"] },
  { key: "tablet", label: "tablet", terms: ["tablet", "tablets"] },
  { key: "celular", label: "celular", terms: ["celular", "celulares", "telefono", "telefonos", "smartphone", "smartphones", "iphone"] },
] as const;

const DISPLAY_FAMILY_KEYS = new Set(["televisor", "monitor", "pantalla", "proyector"]);
const CROSS_FAMILY_INFERENCE_SOURCES = new Set(["tablet", "televisor", "monitor", "pantalla", "proyector"]);

function isAvailableCatalogIdentity(row: CatalogIdentity) {
  return row.isVisible && row.stockUnits > 0 && Number(row.unitPrice) > 0;
}

function normalizeMeasurementValue(value: string) {
  return value.replace(/\s+/g, ".");
}

function measurementLabel(value: string, unit: MeasurementUnit) {
  const formattedValue = normalizeMeasurementValue(value);
  const formattedUnit = unit === "pulgadas"
    ? "pulgadas"
    : unit === "mah"
      ? "mAh"
      : unit === "hz"
        ? "Hz"
        : unit.toUpperCase();
  return `${formattedValue} ${formattedUnit}`;
}

function getCatalogMeasurements(row: CatalogIdentity) {
  const text = normalizeProductQuery(`${row.name} ${row.technicalSpecs ?? ""}`);
  const measurements: CatalogMeasurement[] = [];

  for (const match of text.matchAll(/\b(\d+(?: \d+)?) (pulgadas|gb|tb|mb|mah|hz|mm|cm|kg)\b/g)) {
    const unit = match[2] as MeasurementUnit;
    if (MEASUREMENT_UNIT_SET.has(unit)) {
      measurements.push({ value: match[1], unit });
    }
  }

  return measurements;
}

function getBareNumericTerms(query: string) {
  const tokens = normalizeProductQuery(query).split(/\s+/).filter(Boolean);
  const bare = tokens.filter((token, index) => {
    if (!/^\d+(?: \d+)?$/.test(token)) return false;
    return !MEASUREMENT_UNIT_SET.has(tokens[index + 1] ?? "");
  });
  return [...new Set(bare)];
}

function getDeviceFamily(value: string) {
  const terms = new Set(productQueryTerms(value));
  return DEVICE_FAMILIES.find((family) => family.terms.some((term) => terms.has(term))) ?? null;
}

function appendMeasurementUnit(query: string, value: string, unit: MeasurementUnit) {
  const tokens = normalizeProductQuery(query).split(/\s+/).filter(Boolean);
  let applied = false;

  return tokens.map((token, index) => {
    if (!applied && token === value && !MEASUREMENT_UNIT_SET.has(tokens[index + 1] ?? "")) {
      applied = true;
      return `${token} ${unit}`;
    }
    return token;
  }).join(" ");
}

function uniqueCandidates(rows: CatalogIdentity[]) {
  const candidates = new Map<string, { code: string; name: string }>();
  for (const row of rows) {
    candidates.set(row.id, { code: row.code, name: row.name });
  }
  return Array.from(candidates.values()).slice(0, 4);
}

/** A standalone number is never treated as a price, code, or specification by
 * default. It is eligible for catalog-backed interpretation only when the
 * customer included one product word and omitted every unit/quantity marker. */
export function hasInferableCatalogNumber(query: string) {
  if (/(?:^|\s)(?:s\/|s\.\/|pen)\s*\d|\b\d+(?:[.,]\d+)?\s*(?:soles?|s\/|s\.\/|pen)\b/i.test(query)) {
    return false;
  }
  const normalized = normalizeProductQuery(query);
  if (/\b(?:codigo|cod|modelo|model|sol|soles|pen|unidad|unidades|und|unds|pieza|piezas)\b/.test(normalized)) {
    return false;
  }
  const terms = productQueryTerms(query);
  return getBareNumericTerms(query).length === 1 && terms.some((term) => /[a-z]/.test(term));
}

/**
 * Turns an omitted unit into an explicit catalog query only if the live,
 * saleable catalog supports exactly one interpretation. When the wording
 * appears to point to a different display device, it returns a confirmation
 * proposal rather than silently changing the requested product family.
 */
export function inferCatalogSearchIntent(query: string, rows: CatalogIdentity[]): CatalogSearchInference {
  if (!hasInferableCatalogNumber(query)) return { kind: "none" };

  const resolvedQuery = resolveCatalogQuery(query, rows);
  const [bareNumber] = getBareNumericTerms(resolvedQuery);
  if (!bareNumber) return { kind: "none" };

  const availableRows = rows.filter(isAvailableCatalogIdentity);
  const directRows = availableRows.filter((row) => matchesProductQuery(row, resolvedQuery));
  const directMeasurements = new Map<string, { unit: MeasurementUnit; rows: CatalogIdentity[] }>();

  for (const row of directRows) {
    for (const measurement of getCatalogMeasurements(row)) {
      if (measurement.value !== bareNumber) continue;
      const key = `${measurement.value}:${measurement.unit}`;
      const current = directMeasurements.get(key) ?? { unit: measurement.unit, rows: [] };
      current.rows.push(row);
      directMeasurements.set(key, current);
    }
  }

  if (directMeasurements.size === 1) {
    const [{ unit }] = directMeasurements.values();
    return {
      kind: "resolved",
      query: appendMeasurementUnit(resolvedQuery, bareNumber, unit),
      interpretation: measurementLabel(bareNumber, unit),
    };
  }

  if (directMeasurements.size > 1) {
    const entries = Array.from(directMeasurements.entries());
    return {
      kind: "clarification",
      interpretations: entries.map(([, value]) => measurementLabel(bareNumber, value.unit)),
      candidates: uniqueCandidates(entries.flatMap(([, value]) => value.rows)),
      crossFamily: false,
    };
  }

  // If the named family has no saleable interpretation, look only for display
  // products with the same explicit diagonal. This can surface a likely typo
  // such as "tablet de 32" -> "televisor de 32 pulgadas", but it stays a
  // confirmation rather than an automatic commercial answer.
  const requestedFamily = getDeviceFamily(resolvedQuery);
  if (!requestedFamily || !CROSS_FAMILY_INFERENCE_SOURCES.has(requestedFamily.key)) return { kind: "none" };

  const displayMatches = availableRows.flatMap((row) => {
    const measurement = getCatalogMeasurements(row).find((item) =>
      item.value === bareNumber && item.unit === "pulgadas",
    );
    const family = getDeviceFamily(`${row.name} ${row.category ?? ""}`);
    return measurement && family && DISPLAY_FAMILY_KEYS.has(family.key)
      ? [{ row, family }]
      : [];
  });

  if (!displayMatches.length) return { kind: "none" };

  const byFamily = new Map<string, { label: string; rows: CatalogIdentity[] }>();
  for (const match of displayMatches) {
    const current = byFamily.get(match.family.key) ?? { label: match.family.label, rows: [] };
    current.rows.push(match.row);
    byFamily.set(match.family.key, current);
  }

  const entries = Array.from(byFamily.values());
  return {
    kind: "clarification",
    interpretations: entries.map((entry) => `${entry.label} de ${measurementLabel(bareNumber, "pulgadas")}`),
    candidates: uniqueCandidates(entries.flatMap((entry) => entry.rows)),
    crossFamily: true,
  };
}

/** One edit (including adjacent transposition), never an unrestricted fuzzy match. */
export function oneSpellingEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Resolve spelling against catalog vocabulary. Use the other query terms
 * to disambiguate a typo only when the complete query supports one reading. */
export function resolveCatalogQuery(query: string, rows: CatalogIdentity[]) {
  const vocabulary = new Set(rows.flatMap(row => productQueryTerms(`${row.name} ${row.category ?? ""}`)));
  const protectedWords = new Set(rows.flatMap(row => normalizeProductQuery(`${row.code} ${row.externalCode ?? ""} ${row.brand ?? ""}`).split(/\s+/)));
  const ambiguous: Array<{ index: number; words: string[] }> = [];
  const terms = productQueryTerms(query).map((term, index) => {
    if (term.length < 5 || /\d/.test(term) || protectedWords.has(term) || productTermAlternatives(term).some(word => vocabulary.has(word))) return term;
    const candidates = new Map<string, string>();
    for (const word of vocabulary) {
      if (!/^[a-z]+$/.test(word) || protectedWords.has(word)) continue;
      const plural = `${word}s`;
      const candidate = term.endsWith("s") && /[aeiou]$/.test(word) && oneSpellingEdit(term, plural) ? plural : word;
      if (!oneSpellingEdit(term, candidate)) continue;
      const base = word.endsWith("s") && vocabulary.has(word.slice(0, -1)) ? word.slice(0, -1) : word;
      const previous = candidates.get(base);
      if (!previous || Math.abs(term.length - candidate.length) < Math.abs(term.length - previous.length)) {
        candidates.set(base, candidate);
      }
    }
    const words = [...candidates.values()];
    if (words.length === 1) return words[0];
    if (words.length > 1) ambiguous.push({ index, words });
    return term;
  });
  if (ambiguous.length === 1 && terms.length > 1) {
    const [{ index, words }] = ambiguous;
    const candidates = words.filter(word => {
      const candidate = terms.with(index, word).join(" ");
      return rows.some(row => matchesProductQuery(row, candidate));
    });
    if (candidates.length === 1) terms[index] = candidates[0];
  }
  return terms.join(" ");
}

const CATALOG_IDENTITY_SELECT = {
  localImageUrl: true, wholesaleMinQty: true, unitsPerBox: true, boxPrice: true, wholesalePrice: true,
  id: true,
  name: true,
  code: true,
  externalCode: true,
  brand: true,
  category: true,
  description: true,
  technicalSpecs: true,
  isVisible: true,
  stockUnits: true,
  unitPrice: true,
} as const;

export async function loadCatalogIdentities(where?:IdentityPrisma.ProductWhereInput) {
  return prisma.product.findMany({
    where,
    select: CATALOG_IDENTITY_SELECT,
    orderBy: [{ isFeatured: "desc" }, { name: "asc" }, { id: "asc" }],
  });
}

/** Loads the current catalog only for a query that contains a number whose
 * unit is missing. All conclusions remain grounded in visible, saleable rows. */
export async function inferCatalogSearchIntentFromDatabase(query: string) {
  if (!hasInferableCatalogNumber(query)) return { kind: "none" } as const;
  return inferCatalogSearchIntent(query, await loadCatalogIdentities());
}

/** Resolve identity before checking sale eligibility. Prices/stock are read
 * afresh, never cached in an approximate-search index or supplied by a model. */
export async function searchCatalogIdentity(query: string, limit = 80) {
  query = customerSpelling(query);
  const terms = productQueryTerms(query);
  if (!terms.length || terms.length > 24) return { query, ids: [], unavailableIds: [] };
  const rows = await loadCatalogIdentities();
  const resolved = resolveCatalogQuery(query, rows);
  const matching = rows.filter(row => matchesProductQuery(row, resolved));
  const available = (row: CatalogIdentity) => row.isVisible && row.stockUnits > 0 && Number(row.unitPrice) > 0;
  // Normal product answers stay bounded. A generated catalogue, however,
  // must either cover the whole verified result set or explicitly fail; it
  // must never inherit this conversational-result limit and silently omit
  // matching products.
  const take = limit === Number.POSITIVE_INFINITY
    ? matching.length
    : Math.max(1, Math.min(200, limit));
  return {
    query: resolved,
    ids: matching.filter(available).slice(0, take).map(row => row.id),
    unavailableIds: matching.filter(row => !available(row)).slice(0, take).map(row => row.id),
  };
}

export async function findCatalogProductIds(query: string, limit = 80) {
  return (await searchCatalogIdentity(query, limit)).ids;
}

/**
 * The PDF generator is intentionally different from a chat search: a
 * catalogue request promises a complete saleable collection. Callers must
 * still validate every returned product before delivery, but this removes the
 * 200-result conversational search cap from that strict workflow.
 */
export async function findAllCatalogProductIds(query: string) {
  return (await searchCatalogIdentity(query, Number.POSITIVE_INFINITY)).ids;
}
