import { matchesProductQuery, normalizeProductQuery, productQueryTerms, resolveCatalogQuery, type CatalogIdentity } from "./catalog-query";

export type ProductAvailability = {
  kind: "out-of-stock" | "unavailable" | "absent";
  query: string;
  label: string;
  alternativeIds: string[];
};

export function isSaleableProduct(product: { isVisible?: boolean; stockUnits: number; unitPrice: unknown }) {
  return product.isVisible !== false && product.stockUnits > 0 && Number(product.unitPrice) > 0;
}

function isMosquitoControl(value: string) {
  const text = normalizeProductQuery(value);
  return /\bantimosquitos\b/.test(text) ||
    (/\b(?:raquetas?|raquetes?)\b/.test(text) && /\belectric[oa]s?\b/.test(text)) ||
    (/\b(?:mosquitos?|zancudos?|sancudos?|insectos?)\b/.test(text) &&
      /\b(?:raquetas?|raquetes?|lamparas?|lamaparas?|focos?|repelentes?|exterminadoras?|trampas?)\b/.test(text));
}

function isRelatedMosquitoProduct(row: CatalogIdentity) {
  // Purpose must belong to the item itself, not to a compatibility paragraph.
  const name = normalizeProductQuery(row.name).split(" para ")[0];
  if (/\b(?:funda|cable|soporte|repuesto|juguete|pelota)s?\b/.test(name)) return false;
  return isMosquitoControl(row.name);
}

/** Uses the whole catalog, including exhausted/hidden records. A filtered
 * search returning [] alone is never evidence that the product is unknown. */
export function assessProductAvailability(query: string, rows: CatalogIdentity[], message = query): ProductAvailability | null {
  const terms = productQueryTerms(query);
  if (!terms.length || terms.length > 24) return null;
  const resolved = resolveCatalogQuery(query, rows);
  const matching = rows.filter(row => matchesProductQuery(row, resolved));
  if (matching.some(isSaleableProduct)) return null;

  const mosquitoPurpose = isMosquitoControl(resolved) ||
    (matching.length > 0 && matching.every(row => isMosquitoControl(row.name)));
  const explicitRequest = /\b(?:tiene|tienen|tienes|venden|vende|busco|buscando|necesito|quiero|precio)\b/.test(normalizeProductQuery(message));
  const serviceOrVague = /\b(?:asesor|asesora|persona|vendedor|vendedora|atencion|atender|reclamo|devolucion|garantia|pedido|responder|responde|respuesta|eso|ese|esa|cosa|algo)\b/.test(resolved);
  // A greeting, pronoun or service question must not turn into a stock claim.
  if (!matching.length && (serviceOrVague || (!explicitRequest && !mosquitoPurpose))) return null;

  const insectRacket = /\braquetas?\b/.test(resolved) && mosquitoPurpose;
  const genericRacketRequest = productQueryTerms(resolved).every(term =>
    /^(?:raquetas?|electric[oa]s?|antimosquitos|mosquitos?|zancudos?|insectos?|exterminadoras?|recargables?)$/.test(term),
  );
  const label = insectRacket && genericRacketRequest
    ? "raquetas eléctricas matamosquitos"
    : `«${resolved.slice(0, 120)}»`;
  const kind = !matching.length ? "absent"
    : matching.every(row => row.stockUnits <= 0) ? "out-of-stock" : "unavailable";
  const alternatives = mosquitoPurpose ? rows.filter(row =>
    isSaleableProduct(row) && isRelatedMosquitoProduct(row) && !matching.some(match => match.id === row.id),
  ) : [];
  return { kind, query: resolved, label, alternativeIds: alternatives.slice(0, 3).map(row => row.id) };
}
