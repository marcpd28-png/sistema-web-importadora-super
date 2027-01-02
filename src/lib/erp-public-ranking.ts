import type { CatalogSalesSummary } from "./store-types";

type RankedProduct = { code: string; externalCode: string | null; externalId: string | null };

// Only trim and normalize case. Do not collapse distinct variant codes, remove
// punctuation or match partial codes. Every result must have a real ERP rank.
export function rankPublicProducts<T extends RankedProduct>(products: T[], codes: string[]) {
  const key = (code: string) => code.trim().toUpperCase();
  const exact = new Map<string, Set<T>>();
  const aliases = new Map<string, Set<T>>();
  function add(map: Map<string, Set<T>>, code: string | null, product: T) {
    if (!code || !key(code)) return;
    const id = key(code);
    const entries = map.get(id) ?? new Set<T>();
    entries.add(product); map.set(id, entries);
  }
  for (const product of products) {
    add(exact, product.code, product);
    add(aliases, product.externalCode, product);
    add(aliases, product.externalId, product);
  }
  const ranked = new Set<T>();
  for (const code of codes) {
    const matched = exact.get(key(code)) ?? aliases.get(key(code));
    // An ambiguous ERP alias is not evidence of a sale for two products.
    if (matched?.size === 1) ranked.add([...matched][0]);
  }
  return [...ranked];
}

export function rankingNotice(summary: CatalogSalesSummary, matchedProducts: number, visibleResults: number) {
  if (!summary.hasRealSales) return "El ranking de ventas no está disponible en este momento. Puedes explorar el catálogo completo.";
  if (!matchedProducts) return "El ranking ERP no contiene productos publicados en este momento. Puedes explorar el catálogo completo.";
  if (!visibleResults) return "No hay productos del ranking con estos filtros. Puedes explorar el catálogo completo.";
  if (summary.isStale) return "Último ranking de ventas disponible del ERP; estamos actualizando los datos.";
  if (summary.isPartial) return "Selección del panel del ERP, ordenada por unidades reportadas en los últimos 15 días.";
  return summary.hasDatedSales ? "Ordenados por unidades vendidas en los últimos 15 días." : "Ordenados por unidades vendidas acumuladas en el ERP.";
}
