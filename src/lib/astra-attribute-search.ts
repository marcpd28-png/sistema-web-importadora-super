import { catalogFamilyKey, matchesCatalogProductFamily } from "./catalog-product-family";
import type { CatalogIdentity } from "./catalog-query";
import { gallerySelection } from "./astra-gallery-filter";
import { inches } from "./astra-catalog-constraints";
import { words } from "./astra-policy";
import { getPublicProductName } from "./product-name";
import { normalizeRequest } from "./astra-sales-context";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

type Identity = Pick<CatalogIdentity, "name" | "brand" | "technicalSpecs">;
export type Attributes = {
  noun: string;
  identity: string;
  watts?: number;
  size?: number;
  mount?: string;
  bulb?: boolean;
  control?: boolean;
  light?: boolean;
  bluetooth?: boolean;
  microphone?: boolean;
};
export type AttributeRequest = { attributes: Attributes; query: string; max?: number; quantity?: number; sizeUnverified?: boolean };
export type Difference = "watts" | "brand";

const intro = /^(?:(?:quiero|quisiera|me interesa|necesito|busco|deseo|tendran?|tienes?|tienen|manejan|venden|hay|cuentan con|cuanto (?:esta|cuesta|vale)|a como|precios?|de|del|los|las|el|la|un|una) )+/;
const watt = /\b([1-9]\d{0,3})\s*(?:w|watts?|vatios?)\b/;
const inch = /\b([1-9]\d{0,2})\s*(?:pulg(?:adas?)?|inch(?:es)?)\b/;
const installation = /\b(techo|pared|muro|pedestal|pie|torre|mesa|escritorio|piso|mano|carro|auto)\b/;
const stop = /\b(?:ni|y|o|no|sin|solo|menos|mas|entre|desde|hasta|antes|excepto|otro|otra|similares?|alternativas?|cuanto|diferencia|funciona|compatible|soporta|sirve|incluye|envios?|delivery|fotos?|imagenes?|mayor|mayorista|docenas?|unidades|soles|presupuesto|garantia|pedidos?|caja|compr[eé]|precio|codigos?|repuestos?|accesorios?|soportes?|fundas?)\b/;

// A quantity may precede a product. A measurement always needs its unit.
// Unconsumed words remain mandatory: never turn a failed brand search into
// an unrestricted category search.
export function attributeRequest(raw: string): AttributeRequest | undefined {
  if (raw.length > 160 || /\d[.,]\d|[+@<>]|\d\s*[-/]\s*\d/.test(raw)) return;
  let q = normalizeRequest(raw.replace(/(\d)\s*["″”]/g, "$1 pulgadas "))
    .replace(/\b(luz|control(?: remoto)?) y (luz|control(?: remoto)?)\b/, "$1 $2")
    .replace(intro, "").replace(/ (?:cuanto (?:cuesta|esta|vale)|precios?|disponibles?|tienen|hay stock)$/, "");
  // In a fan inquiry "30 whats" refers to power. Never infer dimensions from watts.
  const sizeUnverified = /^ventilador (?:de )?[1-9]\d{0,3}\s*(?:w|watts?|vatios?|whats|wats) el mas (?:chico|pequeno)$/.test(q);
  if (sizeUnverified) q = q.replace(/ el mas (?:chico|pequeno)$/, "");
  if (/\bventilador(?:es)?\b/.test(q)) q = q.replace(/\b([1-9]\d{0,3})\s*(?:whats|wats)\b/, "$1w");
  const budget = / hasta (?:s )?([1-9]\d{0,4})(?: soles)?$/.exec(q);
  if (budget) q = q.slice(0, budget.index);
  const count = /^([1-9]\d?|dos|tres|cuatro|cinco) (?:unidades de )?(?!(?:w|watts?|vatios?|pulgadas?)\b)(?=[a-z])/.exec(q);
  if (count) q = q.slice(count[0].length);
  if (stop.test(q)) return;
  const tokens = q.split(" ");
  const noun = /\bfocos? ventilador(?:es)?\b/.test(q) ? tokens.find(t => /^ventilador(?:es)?$/.test(t)) : tokens.find(t => catalogFamilyKey(t));
  if (!noun) return;
  const family = catalogFamilyKey(noun);
  if (!family || ["robot", "accessory", "adult", "screen", "tv"].includes(family)) return;
  const isFan = family === "fan";
  const attrs: Attributes = { noun: isFan ? "ventilador" : noun, identity: "" };
  let rest = tokens.filter(t => t !== noun).join(" ");
  if (isFan) {
    if (/\bfocos?\b/.test(rest)) attrs.bulb = true;
    rest = rest.replace(/\bfocos?\b/, " ");
    const type = installation.exec(rest)?.[1];
    if (type) {
      attrs.mount = type.replace(/^muro$/, "pared").replace(/^pie$/, "pedestal")
        .replace(/^escritorio$/, "mesa").replace(/^auto$/, "carro");
      rest = rest.replace(installation, " ");
    }
    if (/\bcontrol(?: remoto)?\b/.test(rest)) {
      attrs.control = true;
      rest = rest.replace(/\bcontrol(?: remoto)?\b/, " ");
    }
    if (/\bluz\b/.test(rest)) {
      attrs.light = true;
      rest = rest.replace(/\bluz\b/, " ");
    }
  }
  if (family === "speaker" || family === "headphone") {
    if (/\b(?:bluetooth|bt)\b/.test(rest)) {
      attrs.bluetooth = true;
      rest = rest.replace(/\b(?:bluetooth|bt)\b/, " ");
    }
    if (/\bmicrofonos?\b/.test(rest)) {
      attrs.microphone = true;
      rest = rest.replace(/\bmicrofonos?\b/, " ");
    }
  }
  const power = watt.exec(rest);
  if (power) {
    attrs.watts = Number(power[1]);
    rest = rest.replace(watt, " ");
  }
  const size = inch.exec(rest);
  if (size) {
    attrs.size = Number(size[1]);
    rest = rest.replace(inch, " ");
  }
  if (watt.test(rest) || inch.test(rest) || (isFan && installation.test(rest))) return;
  const name = words(rest.replace(/\b(?:de|del|la|el|marca|modelo)\b/g, " ")
    .replace(isFan ? /\b(?:para|con|en)\b/g : /\bcon\b/g, " "));
  if ((!name && !power) || (name && (!/[a-z]/.test(name) || name.split(" ").length > 5))) return;
  attrs.identity = name;
  const quantity = count ? Number(count[1]) || (["dos", "tres", "cuatro", "cinco"].indexOf(count[1]) + 2) : undefined;
  if (quantity && budget) return;
  return { attributes: attrs, query: q, max: budget ? Number(budget[1]) : undefined, quantity,
    ...(sizeUnverified ? { sizeUnverified: true } : {}) };
}

// Accept only an explicit list of installation modes in the structured field.
// A warning, accessory description or an unsupported mode cannot be a match.
function originalField(specs: string | null | undefined, field: string) {
  const lines = (specs ?? "").split(/\r?\n/).map(s => s.replace(/\*\*/g, "").replace(/^\s*[-•]?\s*/, ""))
    .filter(s => s.includes(":") && s.split(":")[0].trim().toLowerCase() === field);
  return lines.length === 1 ? lines[0].split(":").slice(1).join(":").trim() : "";
}

export function singleField(specs: string | null | undefined, field: string) {
  return originalField(specs, field).toLowerCase();
}

export function mounts(specs?: string | null) {
  const values = singleField(specs, "montaje").split(/\s*,\s*|\s+(?:y|o)\s+/);
  return values.every(s => /^(?:pared|pedestal|techo|mesa|piso)$/.test(s)) ? values : [];
}

export function catalogFanTypes(name: string, specs?: string | null) {
  if (/\bventilador(?:es)?\b/i.test(name)) {
    if (/\bpotencia(?: declarada)?\s*:/i.test(specs ?? "") && /\b\d+\s*w\b/i.test(name) &&
        !powerOf({ name, brand: null, technicalSpecs: specs })) return [];
    return ["techo", "pared", "mesa", "pedestal"].filter(type => hasType(name, type, specs));
  }
}

export function hasType(name: string, type: string, specs?: string | null) {
  const title = words(getPublicProductName(name));
  if (/\b(?:sin|no|soporte|repuesto|accesorio|tipo ventilador|calefactor)\b/.test(title)) return false;
  return type.split(" con ").every(term => {
    if (mounts(specs).includes(term)) return true;
    if ((term === "control" || term === "control remoto") && singleField(specs, "control") === "control remoto") return true;
    if (term === "luz" && /^(?:luz )?led(?: regulable| de tres tonos)?$/.test(singleField(specs, "iluminación"))) return true;
    if (term === "pared") return /\b(?:pared|muro|mural|wall)\b/.test(title);
    if (term === "pedestal") return /\b(?:pedestal|de pie)\b/.test(title);
    if (term === "mesa") return /\b(?:mesa|escritorio|desktop)\b/.test(title);
    if (term === "carro") return /\b(?:auto|carro|automovil)\b/.test(title);
    if (term === "luz") return /\b(?:luz|luces)\b/.test(title);
    return (" " + title + " ").includes(" " + term + " ");
  });
}


// Structured values take priority over narrative descriptions. Do not use
// digits embedded in a model number, a decimal or a conflicting title.
export function powerOf(row: Identity) {
  const specs = row.technicalSpecs ?? "";
  if ((specs.match(/\bpotencia(?: declarada)?\s*:/gi)?.length ?? 0) > 1) return;
  const value = singleField(specs, "potencia declarada") || singleField(specs, "potencia");
  const field = /^([1-9]\d{0,3})\s*(?:w|watts?|vatios?)$/.exec(value);
  if (/\bpotencia(?: declarada)?\s*:/i.test(row.technicalSpecs ?? "") && !field) return;
  const title = getPublicProductName(row.name);
  const matches = [...title.matchAll(/(?<![\w.,-])([1-9]\d{0,3})\s*(?:w|watts?|vatios?)\b/gi)];
  const values = new Set(matches.map(m => Number(m[1])));
  if (field) values.add(Number(field[1]));
  return values.size === 1 ? [...values][0] : undefined;
}

const brandOf = (row: Identity) => originalField(row.technicalSpecs, "marca") || row.brand?.trim() || "";
const phrase = (haystack: string, needle: string) => (" " + haystack + " ").includes(" " + needle + " ");

function check(attrs: Attributes, row: Identity): "exact" | Difference | undefined {
  const title = words(getPublicProductName(row.name));
  if (/\b(?:duplicado|regalo|obsequio|repuesto|sin|no|replica|imitacion|tipo ventilador)\b/.test(title)) return;
  if (attrs.mount) {
    const modes = mounts(row.technicalSpecs);
    if (/\bmontaje\s*:/i.test(row.technicalSpecs ?? "") && !modes.includes(attrs.mount)) return;
    if (!hasType(row.name, attrs.mount, row.technicalSpecs)) return;
  }
  if (attrs.bluetooth && !/\b(?:bt|bluetooth)\b/.test(title) &&
    !/^bluetooth(?: \d(?:\.\d)?)?$/.test(singleField(row.technicalSpecs, "conexión")) &&
    !/^\d(?:\.\d)?$/.test(singleField(row.technicalSpecs, "bluetooth"))) return;
  if (attrs.microphone && !/\b(?:microfonos?|mic)\b/.test(title) &&
    !/^(?:inalámbrico|con cable|integrado|doble)$/.test(singleField(row.technicalSpecs, "micrófono"))) return;
  if (attrs.bulb && !/\bfoco\b/.test(title)) return;
  if (attrs.control && !hasType(row.name, "control remoto", row.technicalSpecs)) return;
  if (attrs.light && !hasType(row.name, "luz", row.technicalSpecs)) return;
  if (attrs.size && inches(row.name) !== attrs.size) return;
  const brand = words(brandOf(row));
  if (brand && row.brand && words(row.brand) !== brand) return;
  const model = words(singleField(row.technicalSpecs, "modelo"));
  const requested = attrs.identity;
  const matches = !requested || brand === requested || phrase(model, requested) ||
    phrase(brand + " " + model, requested) || (!brand && phrase(title.split(/\b(?:para|compatible|tipo)\b/)[0].trim(), requested));
  const power = attrs.watts && powerOf(row);
  if (attrs.watts && !power) return;
  if (matches && power === attrs.watts) return "exact";
  // A substitute may change just one explicitly disclosed attribute.
  // Never infer compatibility of chargers or other electrical accessories.
  const fan = attrs.noun === "ventilador" && attrs.mount;
  const speaker = catalogFamilyKey(attrs.noun) === "speaker" && attrs.size &&
    !/\b(?:auto|carro|moto|vehiculo|car|techo|empotrable)\b/.test(title);
  if ((!fan && !speaker) || !brand) return;
  if (!matches && power === attrs.watts && /^[a-z]{3,25}$/.test(requested)) return "brand";
  if (fan && matches && power && power !== attrs.watts && (!requested || requested === brand)) return "watts";
}

export function attributeOptions<T extends CatalogIdentity>(request: AttributeRequest, available: T[], limit: number, inventory: T[] = available) {
  const { attributes, max, quantity } = request;
  const selection = gallerySelection(attributes.noun, available);
  if (selection.query !== attributes.noun) return;
  const byId = new Map(available.map(r => [r.id, r]));
  const choices = selection.rows.flatMap(row => {
    const r = byId.get(row.id);
    if (!r || r.code.endsWith(".") || (max !== undefined && Number(r.unitPrice) > max)) return [];
    const match = check(attributes, r);
    return match ? [{ r, match }] : [];
  });
  const exact = choices.filter(c => c.match === "exact").map(c => c.r);
  exact.sort((a, b) => Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code));
  if (exact.length) {
    if (quantity && exact.length > 1) return;
    return { items: exact.slice(0, Math.min(2, limit)), offer: request };
  }
  if (request.sizeUnverified) return;
  const distance = (r: T) => Math.abs((powerOf(r) ?? 0) - (attributes.watts ?? 0));
  const knownBrand = !!attributes.identity && (attributes.noun === "ventilador" || choices.length > 0) && (selection.rows.some(row =>
    words(brandOf(row)) === attributes.identity) || inventory.some(row =>
      row.stockUnits <= 0 && words(brandOf(row)) === attributes.identity &&
      matchesCatalogProductFamily(row, attributes.noun) && check(attributes, row) === "exact"));
  const pick = choices.filter(c => c.match === "watts" || (c.match === "brand" && knownBrand)).sort((a, b) =>
    Number(a.match === "brand") - Number(b.match === "brand") ||
    distance(a.r) - distance(b.r) || Number(a.r.unitPrice) - Number(b.r.unitPrice))[0];
  if (pick && pick.match !== "exact") {
    const difference = pick.match;
    return { items: [pick.r], offer: { ...request, quantity: undefined, alternative: true, difference } };
  }
  if (attributes.noun === "ventilador" && !attributes.size && (knownBrand || !attributes.identity)) {
    return { items: [], offer: { ...request, quantity: undefined } };
  }
}

export function attributeLabel(card: Card, attrs: Attributes, difference: Difference | undefined, fallback: string) {
  if (card.artwork?.conflict || check(attrs, card) !== (difference ?? "exact")) return;
  if (card.specifications?.length) {
    const specs = card.specifications.map(s => s.name + ": " + s.value).join("\n");
    for (const field of ["marca", "modelo", "potencia declarada", "montaje", "control", "iluminación", "conexión", "bluetooth", "micrófono"]) {
      if (singleField(specs, field) !== singleField(card.technicalSpecs, field)) return;
    }
  }
  const brand = brandOf(card);
  if (brand && !/^[\p{L}\d .&'-]{1,32}$/u.test(brand)) return;
  const title = words(getPublicProductName(card.name));
  const power = powerOf(card);
  if (attrs.noun === "ventilador" && brand && power && /\bfoco\b/.test(title) &&
      hasType(card.name, "techo", card.technicalSpecs) && (!attrs.mount || attrs.mount === "techo")) {
    const remote = singleField(card.technicalSpecs, "control") === "control remoto";
    const extras = [attrs.light && "luz", remote && "control remoto"].filter(Boolean).join(" y ");
    return "Foco ventilador de techo " + brand + " de " + power + " W" + (extras ? " con " + extras : "") + " (" + card.code + ")";
  }
  const facts: string[] = [];
  if (attrs.mount && !hasType(card.name, attrs.mount)) facts.push("Montaje en " + attrs.mount);
  if (brand && !phrase(words(fallback), words(brand))) facts.push(brand);
  if (power && (attrs.watts || attrs.noun === "ventilador") && !watt.test(words(fallback))) facts.push(power + " W");
  if (attrs.control && !/\bcontrol remoto\b/.test(title)) facts.push("Control remoto");
  if (attrs.light && !/\bluz\b/.test(title)) facts.push("Luz LED");
  if (attrs.bluetooth && !/\b(?:bluetooth|bt)\b/.test(title)) facts.push("Bluetooth");
  if (attrs.microphone && !/\b(?:microfonos?|mic)\b/.test(title)) facts.push("Micrófono");
  return (facts.length ? facts.join(" · ") + " · " : "") + fallback;
}
