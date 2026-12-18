import { currentOptions, identities } from "./astra-catalog-retrieval";
import { matchesProductQuery, type CatalogIdentity } from "./catalog-query";
import { contextualGalleryQuery, galleryRows } from "./astra-gallery-filter";
export { galleryQuery, galleryRows } from "./astra-gallery-filter";
import type { ShopAssistantReply, ShopAssistantProductCard } from "./shop-assistant-types";

export async function productGallery(message: string, load = identities,
  refresh: (rows: CatalogIdentity[]) => Promise<ShopAssistantProductCard[]> = currentOptions,
  recent: { role: string; text: string }[] = []): Promise<ShopAssistantReply | undefined> {
  const query = contextualGalleryQuery(message, recent);
  if (!query) return;
  const inventory = await load();
  const rows = galleryRows(query, inventory);
  if (!rows.length) {
    const generation = /\bboombox (\d{1,2})\b/.exec(query)?.[1];
    if (generation && /\bjbl\b/.test(query) && /^(?:parlantes? )?jbl (?:parlantes? )?boombox \d{1,2}$/.test(query)) {
      return { text: "Por ahora no tengo el JBL Boombox " + generation + " disponible. ¿Te gustaría ver otras versiones?",
        catalogGallery: true, meta: { intent: "product-unavailable" } };
    }
    // Do not let the more permissive storefront search substitute a
    // compatible accessory, a different generation or a different use.
    if (/\b(ventilador(?:es)?|boombox)\b/.test(query) ||
        inventory.some(r => r.isVisible && matchesProductQuery({ ...r, description: null, technicalSpecs: null }, query))) {
      return { text: "No pude confirmar esa opción en el catálogo. ¿Tienes una foto o el modelo exacto?",
        catalogGallery: true, meta: { intent: "product_clarification" } };
    }
    return;
  }
  const products = await refresh(rows);
  if (!products.length) return { text: "Déjame verificar la disponibilidad de ese producto.",
    catalogGallery: true, meta: { intent: "product-unavailable" } };
  const only = products.length === 1 ? products[0] : null;
  return {
    text: only?.name || "Hay " + products.length + " opciones disponibles.", products, catalogGallery: true,
    contextProductCode: only?.code ?? null, catalogMatchCount: products.length,
    meta: { intent: only ? "product-detail" : "exact-model" },
  };
}
