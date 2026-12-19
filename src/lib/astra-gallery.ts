import { currentOptions, identities } from "./astra-catalog-retrieval";
import { matchesProductQuery, type CatalogIdentity } from "./catalog-query";
import { shoppingSearch, withinBudget } from "./astra-shopping";
import { gallerySelection, matchesVariant } from "./astra-gallery-filter";
export { galleryQuery, galleryRows } from "./astra-gallery-filter";
import type { ShopAssistantReply, ShopAssistantProductCard } from "./shop-assistant-types";

export async function productGallery(message: string, load = identities,
  refresh: (rows: CatalogIdentity[]) => Promise<ShopAssistantProductCard[]> = currentOptions,
  recent: { role: string; text: string }[] = []): Promise<ShopAssistantReply | undefined> {
  const inventory = await load();
  const search = shoppingSearch(message, recent, inventory);
  if (!search) return;
  const { query, memory, follow } = search;
  const { rows: candidates, query: matched } = gallerySelection(query, inventory);
  const rows = candidates.filter(row => matchesVariant(message, row));
  if (candidates.length && !rows.length) return {
    text: "No pude confirmar esa variante. ¿Puedes verificar el código completo o enviarme una foto de la etiqueta?",
    catalogGallery: true, meta: { intent: "product_clarification" },
  };
  // Preserve a verified spelling correction for the public link and follow-ups.
  if (rows.length && matched !== query && memory.query === query) memory.query = matched;
  if (!rows.length) {
    const generation = /\bboombox (\d{1,2})\b/.exec(query)?.[1];
    if (generation && /\bjbl\b/.test(query) && /^(?:parlantes? )?jbl (?:parlantes? )?boombox \d{1,2}$/.test(query)) {
      return { text: "Por ahora no tengo el JBL Boombox " + generation + " disponible. ¿Te gustaría ver otras versiones?",
        catalogGallery: true, meta: { intent: "product-unavailable" } };
    }
    // Do not let the more permissive storefront search substitute a
    // compatible accessory, a different generation or a different use.
    if (follow || /\b(ventilador(?:es)?|boombox)\b/.test(query) ||
        inventory.some(r => r.isVisible && matchesProductQuery({ ...r, description: null, technicalSpecs: null }, query))) {
      return { text: follow
        ? "No encontré una opción que coincida con esas preferencias. Puedo revisar otras alternativas."
        : "No pude confirmar esa opción en el catálogo. ¿Tienes una foto o el modelo exacto?",
        catalogGallery: true, meta: { intent: "product_clarification" } };
    }
    return;
  }
  const products = (await refresh(rows)).filter(p => withinBudget(p.unitPriceValue, memory));
  if (!products.length && memory.max !== undefined) return {
    text: "Por ahora no encontré opciones disponibles dentro de ese presupuesto. Puedo revisar alternativas.",
    shopping: memory, catalogGallery: true, meta: { intent: "product-unavailable" },
  };
  if (!products.length) return { text: "Déjame verificar la disponibilidad de ese producto.",
    catalogGallery: true, meta: { intent: "product-unavailable" } };
  const only = products.length === 1 ? products[0] : null;
  return {
    text: only?.name || "Hay " + products.length + " opciones disponibles.", products, catalogGallery: true, shopping: memory,
    contextProductCode: only?.code ?? null, catalogMatchCount: products.length,
    meta: { intent: only ? "product-detail" : "exact-model" },
  };
}
