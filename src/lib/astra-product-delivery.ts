import { currentOptions, identities, soldOutPhoto } from "./astra-catalog-retrieval";
import { catalogCode, galleryQuery, gallerySelection, matchesVariant } from "./astra-gallery-filter";
import { companionRequest } from "./astra-catalog-context";
import { withinBudget } from "./astra-shopping";
import { publicLabel } from "./astra-product-quote";
import { normalizeRequest, protectedInquiry } from "./astra-sales-context";
import { words, type Evidence, type Policy } from "./astra-policy";
import { photoIntent, photoSubject } from "./astra-photo-request";
import { catalogPhotoCode } from "./telegram-product-image";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import { catalogRequest, searchLink } from "./astra-catalog-search";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

export type ProductPhoto = { code: string; url: string; reference?: string };

// Split only unambiguous runs of product lines. The first and last cards
// retain the introduction and closing question respectively.
export function galleryCaptions(body:string, codes:string[]) {
  if (codes.length<2 || codes.length>5 || new Set(codes).size!==codes.length) return;
  const lines=body.split("\n");
  if(codes.length===2 && lines.length>=2 && lines[0].endsWith("Por ahora está agotado.") &&
    lines[1].startsWith("Como alternativa tengo en stock ") && lines[1].includes("("+codes[1]+")"))
    return [lines[0],lines.slice(1).join("\n")];
  const positions=codes.map(code=>lines.findIndex(line=>line.includes("("+code+")")));
  if (positions.some((pos,i)=>pos<0 || pos!==positions[0]+i ||
    body.split("("+codes[i]+")").length!==2)) return;
  if (lines.some((line,i)=> (i<positions[0] || i>positions[positions.length-1]) &&
      /\([A-Z]+\d[\w-]*\)|S\/\s*\d/i.test(line))) return;
  return positions.map((pos,i)=>lines.slice(i===0?0:pos,i===codes.length-1?lines.length:pos+1).join("\n"));
}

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
    !(ev.recognized || ev.gallery || ev.comparison || ev.shopping || ev.selected)
  )
    return;
  // A leading "y" introduces a follow-up. A conjunction between two
  // requests still needs the multi-product or service route.
  const subject = photoIntent(raw) === "avoid" ? photoSubject(raw) : raw;
  const q = normalizeRequest(subject).replace(/^y /, "");
  const inventory = await identities();
  const code = catalogCode(subject, inventory);
  if (
    !code && /\b(?:y|o|ni|pero|tambien|ademas|garantia|descuento|incluye|oferta|entrega|envios?|unidades?|cuantos|cuantas|horas?|numero|direccion|funciona|compatible|donde|caracteristicas|medidas|demora|devolucion|cuotas|mayor|precio por|docenas?|promo|promocion)\b/.test(
      q,
    )
  )
    return;
  const literal = code ?? galleryQuery(q);
  if (!literal || (!code && literal.length < 3)) return;
  // Reuse the interpretation from the draft only when the entire request
  // describes that family. A named model, colour or use must still match.
  const family = p.interpretNames && ev.shopping?.query === "robots compania" && companionRequest(q) &&
    /^(?:robotitos?|roboticos?|robots?) (?:mesa|compan[ií]a|mascotas?|interactivos?|emocionales?|amigos?|companeros?)$/.test(literal);
  const query = family ? "robots compania" : literal;
  const selection = gallerySelection(query, inventory);
  // Only accept a unique spelling correction if it is the same one that
  // produced the draft. The selector never corrects model digits or colours.
  if (!selection.rows.length || (selection.query !== query && selection.query !== ev.shopping?.query)) return;
  const limit = ev.gallery && p.matchPhoto && p.allProductPhotos && ev.products.length <= 5 ? 5 : p.products;
  const requested = ev.products
    .filter((x) => selection.rows.some((r) => r.id === x.id && r.code === x.code && matchesVariant(raw, r)))
    .slice(0, limit);
  if (!requested.length) return;
  const cards = await currentOptions(requested);
  if (
    cards.length !== requested.length ||
    cards.some((c) => c.unitPriceValue <= 1 || !withinBudget(c.unitPriceValue, ev.shopping) ||
      /https?:|www\.|[\r\n@<>]/i.test(c.name + c.code))
  )
    return;
  const lines = cards.map((card) => publicLabel(card) + " a " + card.unitPrice + " por unidad.");
  // Rebuilding prices for delivery must also preserve an explicit catalog
  // request. Only publish a known filter, never the raw search or its notes.
  if (ev.catalogRequested && p.catalog !== "advisor" && /\bcatalogo\b/.test(q)) {
    const scope = catalogRequest(q);
    const search = scope?.filter && searchLink(scope.filter, scope.max);
    lines.unshift(search ? "Catálogo con precios\n" + catalogPortalUrl + search :
      "Catálogo general\n" + catalogPortalUrl);
  }
  lines.push(cards.length > 1 ? "¿Qué modelo te interesa?" : "¿Es el modelo que buscas?");
  const body = lines.join("\n");
  if (body.length <= 950) return body;
}
export function primaryPhoto(card: Card) {
  if (!card.id || card.artwork?.conflict || !(card.unitPriceValue > 1 && card.stockUnits > 0)) return null;
  return card.catalogPhotos?.find((url) => catalogPhotoCode(url) === card.code) ?? null;
}

// N20 must not match N20-BLUE. A number alone could just be a price.
function citesCode(body: string, sku: string) {
  const code = sku.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = /[a-z]/i.test(sku) ? "(?:^|[^a-z0-9_/.-])" : "(?:c[oó]digo\\s+|\\()";
  return new RegExp(start + code + "(?![a-z0-9_/-]|\\.[a-z0-9])", "i").test(body);
}

// A free-text draft may cite a SKU without being a structured quote. Do
// not expose search results or internal reference images as attachments.
export async function quotedDraft(ev: Evidence, body: string, policy: Policy, load = currentOptions) {
  if (!policy.matchPhoto || ev.photoIntent === "avoid" || ev.writer === "Texto fijo" || ev.catalogLink) return ev;
  const quoted = ev.products.filter(p => {
    if (!p.id || !/[0-9]/.test(p.code) || p.code.length > 64) return false;
    return citesCode(body, p.code);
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
  reference = soldOutPhoto,
) {
  const photos: ProductPhoto[] = [];
  if (!policy.matchPhoto || ev.photoIntent === "avoid" || photoIntent(raw) === "avoid")
    return photos;
  const text = " " + words(body) + " ";
  const groups = ev.resolution?.groups ?? [];
  const original=groups.length===1 && groups[0].kind==="code" ? groups[0].unavailable : undefined;
  // For a written model inquiry show only the purchasable alternative.
  // Existing visual follow-ups can still compare a reference and an offer.
  const comparePhoto = (ev.resolution?.visual && !ev.resolution.modelQuery) || photoIntent(raw) === "request";
  if(original?.soldOut && comparePhoto && body.includes("Por ahora está agotado.")){
    const photo=await reference(original);
    if(photo)photos.push(photo);
  }
  if(!ev.products.length)return photos;
  const ordered = [
    ...groups.map((g) => g.codes[0]),
    ...groups.filter((g) => g.kind !== "kids_sphere").flatMap((g) => g.codes),
    ...ev.products.map((p) => p.code),
  ];
  const quoted = ev.products.filter(
    (p) =>
      (/^[a-z]+\d+[a-z]*$/i.test(p.code) ? citesCode(body, p.code) : text.includes(" " + words(p.code) + " ")) ||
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
