import { currentOptions, identities } from "./astra-catalog-retrieval";
import { galleryQuery, gallerySelection } from "./astra-gallery-filter";
import { publicLabel } from "./astra-product-quote";
import { normalizeRequest, protectedInquiry } from "./astra-sales-context";
import { words, type Evidence, type Policy } from "./astra-policy";
import { photoIntent } from "./astra-photo-request";
import { catalogPhotoCode } from "./telegram-product-image";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

export type ProductPhoto = { code: string; url: string };

// A search result is not itself permission to quote. Re-run the full
// literal query, then intersect with the product identities in this draft.
export async function verifiedGallery(raw: string, ev: Evidence, p: Policy) {
  if (
    !p.enabled ||
    ev.medium ||
    ev.bundle ||
    !ev.products.length ||
    ev.resolution ||
    protectedInquiry(raw) ||
    !(ev.gallery || ev.comparison || ev.shopping || ev.selected)
  )
    return;
  const q = normalizeRequest(raw);
  if (
    /\b(?:y|o|ni|pero|tambien|ademas|garantia|descuento|incluye|oferta|entrega|envios?|unidades?|cuantos|cuantas|horas?|numero|direccion|funciona|compatible|donde|caracteristicas|medidas|demora|devolucion|cuotas|mayor|precio por|docenas?|promo|promocion)\b/.test(
      q,
    )
  )
    return;
  const query = galleryQuery(q);
  if (!query || query.length < 3) return;
  const selection = gallerySelection(query, await identities());
  if (selection.query !== query || !selection.rows.length) return;
  const requested = ev.products
    .filter((x) => selection.rows.some((r) => r.id === x.id && r.code === x.code))
    .slice(0, p.products);
  if (!requested.length) return;
  const cards = await currentOptions(requested);
  if (
    cards.length !== requested.length ||
    cards.some((c) => c.unitPriceValue <= 1 || /https?:|www\.|[\r\n@<>]/i.test(c.name + c.code))
  )
    return;
  const lines = cards.map((card) => publicLabel(card) + " a " + card.unitPrice + " por unidad.");
  lines.push(cards.length > 1 ? "¿Qué modelo te interesa?" : "¿Es el modelo que buscas?");
  const body = lines.join("\n");
  if (body.length <= 950) return body;
}
export function primaryPhoto(card: Card) {
  if (!card.id || card.artwork?.conflict || !(card.unitPriceValue > 1 && card.stockUnits > 0)) return null;
  return card.catalogPhotos?.find((url) => catalogPhotoCode(url) === card.code) ?? null;
}

// A free-text draft may cite a SKU without being a structured quote. Do
// not expose search results or internal reference images as attachments.
export async function quotedDraft(ev: Evidence, body: string, policy: Policy, load = currentOptions) {
  if (!policy.matchPhoto || ev.photoIntent === "avoid" || ev.writer === "Texto fijo" || ev.catalogLink) return ev;
  const quoted = ev.products.filter(p => {
    if (!p.id || !/[0-9]/.test(p.code) || p.code.length > 64) return false;
    const code = p.code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // N20 must not match N20-BLUE. A number alone could just be a price.
    const start = /[a-z]/i.test(p.code) ? "(?:^|[^a-z0-9_/.-])" : "(?:c[oó]digo\\s+|\\()";
    return new RegExp(start + code + "(?![a-z0-9_/-]|\\.[a-z0-9])", "i").test(body);
  });
  if (!quoted.length) return ev;
  const cards = await load(quoted);
  if (cards.length !== quoted.length || cards.some((c, i) => c.id !== quoted[i].id || c.code !== quoted[i].code ||
      c.unitPrice !== quoted[i].price || c.stockUnits !== quoted[i].stock)) return;
  return { ...ev, quotedPhotos: true, products: ev.products.map(p => {
    const card = cards.find(c => c.id === p.id && c.code === p.code);
    return { ...p, photo: card && !p.omitted ? primaryPhoto(card) : null };
  }) };
}

// Drafts may have no attachments or may contain the entire search result.
// Deliver only the current gallery entry for a product actually quoted.
// For an album, show the first option for each subject before colour variants.
export async function deliveryPhotos(
  ev: Evidence,
  policy: Policy,
  raw: string,
  body: string,
  load = currentOptions,
) {
  const photos: ProductPhoto[] = [];
  if (!policy.matchPhoto || !ev.products.length || ev.photoIntent === "avoid" || photoIntent(raw) === "avoid")
    return photos;
  const text = " " + words(body) + " ";
  const groups = ev.resolution?.groups ?? [];
  const ordered = [
    ...groups.map((g) => g.codes[0]),
    ...groups.filter((g) => g.kind !== "kids_sphere").flatMap((g) => g.codes),
    ...ev.products.map((p) => p.code),
  ];
  const quoted = ev.products.filter(
    (p) =>
      text.includes(" " + words(p.code) + " ") ||
      groups.some(
        (g) => g.kind === "kids_sphere" && g.codes.includes(p.code) && text.includes("echo dot kids"),
      ),
  );
  const cards = await load(quoted.slice(0, 12));
  const indexed = new Map(cards.map((c) => [c.code, c]));
  for (const code of new Set(ordered)) {
    if (
      groups.some(
        (g) =>
          g.kind === "kids_sphere" && g.codes.includes(code) && photos.some((f) => g.codes.includes(f.code)),
      ) &&
      ev.photoIntent !== "request"
    )
      continue;
    const card = indexed.get(code);
    if (!card || !ev.products.some((p) => p.id === card.id && p.code === code)) continue;
    if (!quoted.some((p) => p.id === card.id)) continue;
    const url = primaryPhoto(card);
    if (ev.resolution?.type === "alternatives" && ev.photoIntent !== "request" &&
        ev.products.some(p => p.code === code && p.omitted && !p.photo)) continue;
    if (url) photos.push({ code, url });
    if (photos.length === 5) break;
  }
  return photos;
}
