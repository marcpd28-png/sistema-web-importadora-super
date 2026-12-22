import { normalizeModel } from "./astra-gallery-filter";
import { catalogAnswer } from "./astra-sales-context";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import type { Evidence, Policy } from "./astra-policy";
import { productQueryTerms, productTermAlternatives } from "./catalog-query";
import { getStorefrontCategorySlug, STOREFRONT_CATEGORIES, STOREFRONT_FAMILIES } from "./storefront-taxonomy";

const store = "https://tiendavirtualsuper.com/?";
const key = (value: string) => productQueryTerms(normalizeModel(value)).join(" ");
const shelves = new Map<string, string>();
for (const [slug, label, parent] of STOREFRONT_CATEGORIES) {
  const family = STOREFRONT_FAMILIES.find(([id]) => id === parent)?.[1];
  for (const name of [slug.replaceAll("-", " "), label, label + " " + family]) {
    const term = key(name);
    if (term) shelves.set(term, slug);
  }
}
for (const [slug, label] of STOREFRONT_FAMILIES) {
  if (!shelves.has(key(label))) shelves.set(key(label), "familia-" + slug);
}

function categorySlug(query: string) {
  if (shelves.has(query) || query.includes(" ")) return shelves.get(query);
  // An exact department or a singular/synonym can use its public slug.
  // Never drop additional terms (brand, model, colour) from a search.
  return productTermAlternatives(query).map(form => shelves.get(form)).find(Boolean);
}

function destination({ shopping, products }: Evidence) {
  const first = products[0];
  const purpose = shopping?.use === "carro" || shopping?.use === "industrial" ? shopping.use : "";
  const query = [shopping?.query, purpose, shopping?.color].filter(Boolean).join(" ");
  let filter: string;
  if (products.length === 1) {
    filter = "q=" + encodeURIComponent(first.code);
  } else if (/^[a-z0-9 ]{1,120}$/.test(query) && !/\d{8}|\b(?:correo|enlace|numero|https?|www)\b/.test(query)) {
    const slug = categorySlug(query);
    filter = slug ? "category=" + slug : "q=" + encodeURIComponent(query);
  } else {
    // Older quotes may not have shopping memory. Only use verified product data.
    const slug = getStorefrontCategorySlug(first);
    filter = products.every(p => getStorefrontCategorySlug(p) === slug)
      ? "category=" + slug : "q=" + encodeURIComponent(first.code);
  }
  const price = (name: string, n?: number) => n !== undefined && Number.isFinite(n) && n >= 0 ? "&" + name + "=" + n : "";
  return store + filter + price("minPrice", shopping?.min) + price("maxPrice", shopping?.max);
}

// Run after confirmed deliveries have been excluded, including on re-quote.
// Keep product identities for stock and price checks, never queue a link as a photo.
export function photoDelivery(text: string, evidence: Evidence, policy?:Policy): { text: string; evidence: Evidence } {
  const attach=(body:string)=>policy?.catalog!=="advisor" && evidence.catalogRequested && !body.includes(catalogPortalUrl)
    ? body+"\n"+catalogAnswer("catalog",policy) : body;
  text=attach(text);
  const photos = evidence.products.reduce((n, p) => n + Number(!!p.photo) + (p.extraPhotos?.length ?? 0), 0);
  if (photos <= 10) {
    if (!evidence.catalogLink) return { text, evidence };
    const current = { ...evidence };
    delete current.catalogLink;
    return { text, evidence: current };
  }
  const url = destination(evidence);
  const lines = text.split("\n");
  const lead = evidence.recognized ? text : evidence.gallerySummary ? lines[0] : "Tenemos " + evidence.products.length + " modelos disponibles.";
  const question = evidence.gallerySummary && lines.at(-1)?.startsWith("¿") ? lines.at(-1) : "";
  const link = evidence.recognized ? "Fotos y detalles del producto" : "Aquí puedes ver los modelos y precios";
  const reply = [lead, link, url, question].filter(Boolean).join("\n");
  const products = evidence.products.map(product => {
    const item = { ...product, photo: null };
    delete item.extraPhotos;
    delete item.photoViews;
    delete item.caption;
    return item;
  });
  return {
    text: attach(reply.length <= 600 ? reply : link + "\n" + url),
    evidence: { ...evidence, products, catalogLink: { url, photos } },
  };
}
