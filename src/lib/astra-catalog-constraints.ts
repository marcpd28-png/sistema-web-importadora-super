import { companionRequest } from "./astra-catalog-context";
import { galleryQuery, gallerySelection } from "./astra-gallery-filter";
import { words } from "./astra-policy";
import { normalizeRequest } from "./astra-sales-context";
import type { CatalogIdentity } from "./catalog-query";
import { getPublicProductName } from "./product-name";

type Measurement = { kind: "inches"; query: string; sizes: number[] };
type Constraint = Measurement | { kind: "robot"; model: string };

// Require a unit attached to the complete number. Watts, SKUs and fractional
// measurements must never be mistaken for a whole-inch option.
const inchLabel = /(?<![\w.,])([1-9]\d{0,2})\s*(?:["″”]|pulg(?:adas?)?\b|inch(?:es)?\b)/gi;
export function inches(name: string) {
  const sizes = new Set(Array.from(name.matchAll(inchLabel), m => Number(m[1])));
  return sizes.size === 1 ? [...sizes][0] : 0;
}

const intro = /^(?:(?:disculp[ae]|me (?:podria|puede|puedes|podrias) (?:decir|indicar|dar)|quisiera saber|quiero saber|quisiera|quiero|me interesa|busco|necesito|tienen|tienes|hay|cuanto cuesta|cuanto esta|cual es|precios?|de|del|los|las|el|la|un|una|modelo) )+/;
const outro = / (?:cuanto es el precio|cuanto cuesta|cuanto esta|precio|hay stock|esta disponible)$/;

// Only parse complete, single-product requests. Leave quantities, service
// topics, combined quotes and budget comparisons to the bundle path.
export function catalogConstraint(raw: string): Constraint | undefined {
  if (/\d[.,]\d/.test(raw)) return;
  const q = normalizeRequest(raw.replace(inchLabel, "$1 pulgadas ")).replace(/^consulta /, "")
    .replace(intro, "").replace(outro, "").replace(/^(robot(?: inteligente)?) eiliko$/, "$1 eilik");
  const size = /^([a-z][a-z ]{1,64}?) (?:de )?([1-9]\d{0,2}(?:(?: pulgadas)? (?:o|y) [1-9]\d{0,2}){0,4}) pulgadas$/.exec(q);
  if (size && /^(?:les? )?quedan?$/.test(size[1])) return;
  if (size && !/\b(?:y|o|unidades|docenas?|con|envio|catalogo|cuanto|cuantos|cuantas|hasta|desde|entre|para mi)\b/.test(size[1])) {
    const query = galleryQuery(size[1]);
    const sizes = [...new Set(size[2].match(/\d+/g)?.map(Number))];
    if (query && sizes.length) return { kind: "inches", query, sizes };
  }
  const subject = q.replace(/ (?:al mayor|por mayor|mayorista)$/, "");
  const model = subject.replace(/^(?:mini )?robot(?: inteligente| de compania)? (?:modelo )?/, "");
  if (!model || /\b(?:y|o|para|con|sin|no|unidades|envios?|de|por|catalogo|fotos?|precio|stock)\b/.test(model)) return;
  const names = companionRequest(subject)?.names;
  if (names?.length === 1 && words(names[0]) === model) return { kind: "robot", model };
  if (model !== subject && /\d/.test(model) && /^[a-z][a-z0-9 ]{1,32}$/.test(model)) return { kind: "robot", model };
}

export function namedRobot<T extends CatalogIdentity>(model: string, rows: T[]) {
  const matches = rows.filter(r => {
    const title = words(getPublicProductName(r.name));
    return /^(?:sq )?(?:mini )?robot (?:inteligente )?/.test(title) &&
      (" " + title + " ").includes(" " + model + " ");
  });
  if (matches.length === 1) return matches[0];
}

// When the customer asks for a series, keep the numbered versions distinct.
// Neither a robot camera nor an accessory belongs in a companion robot offer.
export function emoModels<T extends CatalogIdentity>(rows: T[]) {
  return rows.filter(r => /^(?:sq )?(?:mini )?robot inteligente emo ?[12]$/.test(words(getPublicProductName(r.name))))
    .sort((a, b) => Number(a.unitPrice) - Number(b.unitPrice));
}

export function measuredOptions<T extends CatalogIdentity>(request: Measurement, rows: T[], limit: number) {
  const { sizes, query } = request;
  const measured = rows.filter(r => inches(r.name));
  const selection = gallerySelection(query, measured);
  if (selection.query !== query) return [];
  const ids = new Set(selection.rows.map(r => r.id));
  const matches = measured.filter(r => ids.has(r.id)).sort((a, b) =>
    Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code));
  const exact = matches.filter(r => sizes.includes(inches(r.name)));
  if (!exact.length) {
    const distance = (r: T) => Math.min(...sizes.map(n => Math.abs(n - inches(r.name))));
    return matches.sort((a, b) => distance(a) - distance(b)).slice(0, 1);
  }
  // Show at least one result per requested measurement before extra colours.
  const first = sizes.flatMap(n => exact.filter(r => inches(r.name) === n).slice(0, 1));
  return [...new Set([...first, ...exact])].slice(0, Math.max(first.length, limit));
}
