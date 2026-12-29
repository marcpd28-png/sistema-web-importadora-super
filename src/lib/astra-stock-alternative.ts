import { catalogFamilyKey } from "./catalog-product-family";
import type { CatalogIdentity as Row } from "./catalog-query";
import { isAdultAssistantProduct } from "./shop-assistant";
import { getPublicProductName } from "./product-name";
import { isBlockedPublicProductCode } from "./public-product-blocklist";
import { variantGroupKey } from "./storefront-taxonomy";
import { normalizeModel } from "./astra-gallery-filter";
import { words } from "./astra-policy";
import { catalogFanTypes } from "./astra-attribute-search";
import { isConvertibleFan } from "./astra-photo-options";
import { inches } from "./astra-catalog-constraints";

export const maxStockAlternatives = 2;

const safe = (r: Row) => !isBlockedPublicProductCode(r.code) && !isAdultAssistantProduct(r) &&
  !/https?:|www\.|[@\r\n<>]|\bs\s*\/|\bsoles\b/i.test(r.name + r.code);
const publicName = (r: Row) => getPublicProductName(r.name);
const notForSale = (r: Row) => !r.isVisible || r.stockUnits <= 0;

// Only identify an actual catalog entry, never infer a shortage from an empty search.
export function unavailableByName(q: string, rows: Row[]) {
  const subject = q.replace(/^(?:(?:este|ese|esa|precio|cuanto|cuesta|esta|tienen|tienes|hay|de|del|el|la|stock|disponible|busco|quiero|me interesa|codigo|modelo|foto|fotos|y) )+/, "")
    .replace(/ (?:sin fotos?|solo texto|por mayor|al mayor|precio|hay stock|esta disponible|disponible|cuanto cuesta)$/, "");
  if (!/[a-z]/.test(subject) || subject.length > 120) return;
  if (!/\d/.test(subject) && !/^[a-z]{3,}(?: [a-z]{2,}){2,}$/.test(subject)) return;
  const exact = rows.filter(r => words(r.code) === subject);
  const named = exact.length ? exact : rows.filter(r => {
    const name = words(publicName(r));
    return name === subject || (/\b[a-z]{1,10}\d{1,6}[a-z]?\b/.test(subject) &&
      subject.length >= 4 && (" " + name + " ").includes(" " + subject + " "));
  });
  if (named.length === 1 && named[0].stockUnits <= 0 && safe(named[0])) return named[0];
}

// Count the additional panels, excluding the laptop's own screen. Some ERP
// descriptions count all displays instead. Use the model and the title here.
function extension(name: string) {
  if (!/\bextensor\b/.test(name) || !/\b(?:screen|pantallas?|monitor)\b/.test(name)) return;
  if (/\b(?:dcm6|doble|triple screen|(?:2|dos) pantallas)\b/.test(name)) return 2;
  if (/\b(?:scm6|(?:1|una) pantalla)\b/.test(name)) return 1;
  return 0;
}

const measurements = (name: string) => name.match(/\b\d+(?:[.,]\d+)?\s*(?:"|″|pulgadas?\b|inch\b)/i)?.[0]
  .replace(/[^\d.,]/g, "").replace(",", ".");
const part = /\b(?:funda|estuche|cable|bateria|repuesto|protector|soporte|adaptador|cargador|accesorio|control remoto|correa|carcasa|base)s?\b/;
const purposes = /\b(?:infantil|ninos?|kids|bebes?|mascotas?|auto|carro|moto|techo|pared|pedestal|industrial|exterior|seguridad|vigilancia|espia|gamer|gaming|foco|solar|inalambrico|cableado|interactiv[ao]|sombrero|gorro|cuello|ropa)\b/g;
const purpose = (s: string) => [...new Set(s.replace(/\b(?:infantil|ninos?|kids)\b/g, "infantil")
  .replace(/\bcarro\b/g, "auto").match(purposes))].sort().join(" ");
const tokens = (s: string) => new Set(s.split(" ").filter(t => t.length >= 4 && !/\d/.test(t) &&
  !/^(?:para|tipo|marca|modelo|color|negro|blanco|gris|azul|rojo|verde|nuevo|incluye|compatible|pulgadas)$/.test(t)));

// Rank by identity and use before price. Only a live card with a matching photo
// can be quoted. Similar prices or the same department alone are insufficient.
export function stockAlternatives(source: Row, rows: Row[]) {
  if (source.stockUnits > 0 || !safe(source)) return [];
  const name = normalizeModel(publicName(source));
  const family = catalogFamilyKey(name, "name");
  const panels = extension(name);
  const size = measurements(source.name);
  const use = purpose(name);
  const group = variantGroupKey(source);
  const convertible = isConvertibleFan(source);
  const terms = tokens(name.split(" para ")[0]);
  const ranked: { row: Row; score: number }[] = [];
  for (const row of rows) {
    if (row.id === source.id || row.code === source.code || notForSale(row) || !(Number(row.unitPrice) > 1) || !safe(row)) continue;
    // A stand fan can replace the pedestal use of a 3-in-1. Its own title
    // must be shown, without inheriting the original's size or features.
    if (convertible) {
      const title = words(publicName(row));
      if (!/^(?:sq )?ventilador\b/.test(title) ||
          /\b(?:auto|carro|techo|foco|mini|portatil|mano|repuesto|accesorio|sombrero|cuello|solar|soporte|laptop)\b/.test(title)) continue;
      const sameType = isConvertibleFan(row);
      const mounts = catalogFanTypes(row.name, row.technicalSpecs) ?? [];
      if (!sameType && !mounts.includes("pedestal")) continue;
      const sameSize = inches(source.name) > 0 && inches(row.name) === inches(source.name);
      ranked.push({ row, score: (sameSize ? 10 : 0) + (sameType ? 5 : 0) + mounts.length });
      continue;
    }
    const candidate = normalizeModel(publicName(row));
    const variant = group === variantGroupKey(row);
    if (size !== measurements(row.name) || purpose(candidate) !== use) continue;
    if (panels !== extension(candidate)) continue;
    if (!variant && (part.test(candidate) || part.test(name) || panels === 0)) continue;
    if (family !== catalogFamilyKey(candidate, "name")) continue;
    const shared = [...tokens(candidate.split(" para ")[0])].filter(t => terms.has(t)).length;
    const sameCategory = !!source.category && row.category === source.category;
    if (!variant && !panels) {
      if (family === "accessory" || (!family && !sameCategory)) continue;
      if (shared < 2 && !(shared && family && sameCategory && (size || use))) continue;
    }
    ranked.push({ row, score: (variant ? 100 : 0) + shared * 3 + (sameCategory ? 2 : 0) });
  }
  return ranked.sort((a, b) => b.score - a.score || Number(a.row.unitPrice) - Number(b.row.unitPrice) ||
    a.row.code.localeCompare(b.row.code)).slice(0, 12).map(x => x.row);
}
