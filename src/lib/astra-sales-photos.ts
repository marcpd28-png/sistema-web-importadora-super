import sharp from "sharp";
import { inFilter } from "./astra-brief-offer";
import { catalogFilter, webPreviewSize, parseGalleryScope, jblSpeakers } from "./astra-catalog-search";
import { matchesGalleryScope, resolveGalleryScope, galleryWords } from "./web-gallery-scope";
import { getPublicProductName } from "./product-name";
import { resolveProductBrand } from "./product-discovery";
import { catalogFanTypes } from "./astra-attribute-search";
import { getReviewedCategoryName } from "./storefront-taxonomy";
import { catalogKey, gallerySelection } from "./web-catalog";
import { prisma } from "./prisma";
import { salesGuard } from "./astra-eligibility";
import { buildSellableProductWhere } from "./store-shared";
import { isAdultAssistantProduct } from "./shop-assistant";
import { catalogPhotoCode, catalogPhotoUrls } from "./telegram-product-image";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { catalogFile } from "./astra-catalog-upload";
import { photoIntent } from "./astra-photo-request";
import type { Answer, Cart } from "./astra-chat-cart";
import type { ProductPhoto } from "./astra-product-delivery";
import { Prisma } from "@prisma/client";
import { inches } from "./astra-catalog-constraints";
import { isConvertibleFan } from "./astra-photo-options";
import { maxStockAlternatives, stockAlternatives, unavailableByName } from "./astra-stock-alternative";
import { normalizeRequest, protectedInquiry } from "./astra-sales-context";
import { behavior, matchRule } from "./astra-training";
import { selected } from "./astra-options";
import type { Policy } from "./astra-policy";
import { formatCurrency } from "./utils";
import type { CatalogIdentity } from "./catalog-query";

// Preserve the ERP identifier exactly, including spaces, parentheses and slash
// variants. The gallery encodes it as hex. It is never a local file path.
function printableCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-z0-9(][a-z0-9()_. /}-]{0,63}$/i.test(value) &&
    /[a-z0-9]/i.test(value) &&
    value.trim() === value &&
    !/\.{2}|\/{2}|[\r\n]/.test(value)
  );
}

export function photoCodes(answer: Answer) {
  if (!["ask", "select", "summary"].includes(answer.kind)) return [];
  const { choices, webOrder, extra } = answer.cart;
  const references = [...(choices ?? []), ...(webOrder?.items.map((p) => p.code) ?? []), extra];
  return [
    ...new Set(
      references.filter(
        (code): code is string => printableCode(code) && answer.text.includes("(" + code + ")"),
      ),
    ),
  ].slice(0, 5);
}

export async function salesPhotos(answer: Answer, raw: string, prior: Cart, db: import("@prisma/client").Prisma.TransactionClient=prisma) {
  const intent = photoIntent(raw);
  if (intent === "avoid" || (prior.noPhotos && intent !== "request")) return [];
  const photos = await verifiedPhotos(photoCodes(answer), db);
  if (intent !== "request" && photos.every((p) => prior.shown?.includes(p.url))) return [];
  // Keep all candidates together for comparisons, even if one is familiar.
  return photos.filter(
    (p) => intent === "request" || answer.kind === "select" || !prior.shown?.includes(p.url),
  );
}

type Reader = Pick<import("@prisma/client").Prisma.TransactionClient, "product">;
type StockCheck = { soldOut: string[]; prices: Map<string, number> };
type GalleryReply = { photos: ProductPhoto[]; text: string; check?: StockCheck };

// A photo request is not a reservation. Keep the inventory stable only while
// writing the WEB reply, never across a network upload or an AI call.
export async function lockWebPhotoStock(tx: Prisma.TransactionClient, photos: ProductPhoto[], check?: StockCheck) {
  const codes = [...new Set([...photos.map(p => p.code), ...(check?.soldOut ?? [])])];
  if (!codes.length) return true;
  const rows = await tx.$queryRaw<{code:string; stockUnits:number; unitPrice:Prisma.Decimal; isVisible:boolean}[]>`
    SELECT code, "stockUnits", "isVisible", "unitPrice" FROM "Product" WHERE code IN (${Prisma.join(codes)})
    ORDER BY code FOR SHARE`;
  return rows.length === codes.length && rows.every(row => {
    if (check?.soldOut.includes(row.code)) return row.stockUnits <= 0 && !photos.some(p => p.code === row.code);
    const price = Number(row.unitPrice);
    return row.isVisible && row.stockUnits > 0 && price > 1 && (!check || check.prices.get(row.code) === price);
  });
}

const stockFields = {
  id:true, code:true, name:true, category:true, externalCode:true, brand:true,
  stockUnits:true, unitPrice:true, isVisible:true,
} as const;

// Hidden does not mean sold out. Only a confirmed zero permits the notice.
async function soldOutProducts(codes: string[], db: Reader) {
  const rows = await db.product.findMany({
    where: { ...salesGuard, code: { in: codes, mode: "insensitive" } },
    select: stockFields,
  });
  return codes.flatMap(code => {
    const matches = rows.filter(row => row.code.toUpperCase() === code.toUpperCase());
    const row = matches.find(row => row.code === code) ?? (matches.length === 1 ? matches[0] : undefined);
    return row && row.stockUnits <= 0 && printableCode(row.code) && !isAdultAssistantProduct(row) ? [row] : [];
  });
}

function label(row: CatalogIdentity) {
  const name = getPublicProductName(row.name).replace(/\s+/g, " ").trim();
  return !name || /https?:|www\.|[@<>]|\bs\s*\/|\bsoles\b/i.test(name) ? row.code : name.slice(0, 90) + " (" + row.code + ")";
}

async function soldOutGallery(db: Reader, empty: CatalogIdentity[], requested: ProductPhoto[],
  limit: number, unconfirmed = false): Promise<GalleryReply> {
  const soldOut = empty.map(p => p.code);
  const fans = empty.every(isConvertibleFan);
  const size = fans && inches(empty[0].name);
  const subject = fans ? "Los ventiladores 3 en 1" +
    (size && empty.every(row => inches(row.name) === size) ? " de " + size + " pulgadas" : "") +
    " (" + soldOut.join(", ") + ")" : "Los modelos " + soldOut.join(", ");
  const lines = [empty.length === 1 ? "El modelo " + label(empty[0]) + " está agotado por el momento. 😔"
    : subject + " están agotados por el momento. 😔"];
  if (unconfirmed) lines.push("No pude confirmar todos los demás modelos.");
  const prices = new Map<string, number>();
  const check = { soldOut, prices };
  if (!limit) return { photos: [], text: lines.join("\n"), check };
  const catalog = await db.product.findMany({
    where: { AND: [salesGuard, buildSellableProductWhere()], stockUnits: { gt: 0 }, unitPrice: { gt: 1 },
      ...(fans && !requested.length ? { name: { contains: "ventilador", mode: "insensitive" as const } } : {}) },
    select: { ...stockFields, technicalSpecs: empty.some(isConvertibleFan) },
  });
  const byCode = new Map(catalog.map(row => [row.code, row]));
  const originals = requested.filter(p => byCode.has(p.code));
  const seen = new Set(requested.map(p => p.code));
  const ranked = empty.map(source => stockAlternatives(source, catalog));
  // Interleave matches for multiple sold-out items and show a given SKU once.
  const candidates = new Set<string>();
  for (let i = 0; i < Math.max(...ranked.map(rows => rows.length)); i++) {
    for (const rows of ranked) {
      const code = rows[i]?.code;
      if (code && printableCode(code) && !seen.has(code)) candidates.add(code);
    }
  }
  const alternatives = (await verifiedPhotos([...candidates], db))
    .slice(0, Math.min(limit, maxStockAlternatives, webPreviewSize - originals.length));
  const photos = [...originals, ...alternatives];
  for (const [i, photo] of photos.entries()) {
    if (i === 0 && originals.length) lines.push("Estos son los modelos que pediste y que tengo en stock.");
    if (i === originals.length) lines.push(alternatives.length === 1
      ? "😊 Te muestro una alternativa similar con stock." : "😊 Te muestro alternativas similares con stock.");
    const row = byCode.get(photo.code)!;
    const price = Number(row.unitPrice);
    prices.set(row.code, price);
    lines.push((i + 1) + ". " + label(row) + " · " + formatCurrency(price) + " por unidad");
  }
  if (!photos.length) lines.push("No encontré una opción similar disponible. ¿Qué característica es la más importante para ti?");
  else lines.push(photos.length === 1 ? "¿Te interesa este modelo?" : "¿Cuál te interesa?");
  return { photos, text: lines.join("\n"), check };
}

export async function exactStockGallery(raw: string, db: Reader, limit: number) {
  // Preserve punctuation in the SKU, including a final period.
  const code = /^[¿¡]?(?:(?:(?:tienes?|tienen|hay|queda)(?: stock)?|stock|precio|cu[aá]nto cuesta|fotos?) (?:de |del |el )?(?:modelo )?)?([a-z][\w.-]*\d[\w.-]{0,48})(?: en stock| disponible)?[?!]*$/i.exec(raw)?.[1];
  if (code) return soldOutByCode(code, db, limit);
}

export async function soldOutByCode(code: string, db: Reader, limit: number) {
  if (!printableCode(code)) return;
  const empty = await soldOutProducts([code], db);
  if (empty.length) return soldOutGallery(db, empty, [], limit);
}

export async function requestedGallery(codes: string[], db: Reader, limit: number): Promise<GalleryReply> {
  const photos = await verifiedPhotos(codes, db, { photoRequest: true });
  const missing = codes.filter(code => !photos.some(p => p.code.toUpperCase() === code.toUpperCase()));
  if (!missing.length) return { photos, text: "Fotos del catálogo" };
  const empty = await soldOutProducts(missing, db);
  if (empty.length) return soldOutGallery(db, empty, photos, limit, empty.length < missing.length);
  return { photos, text: photos.length
    ? "Te envío las fichas que pude verificar. Por ahora no tengo fotos disponibles de todos los modelos que pediste."
    : "Por ahora no tengo fotos disponibles de los modelos que pediste." };
}

// Resolve only an identified shortage here. Leave other conversations, payments
// and ambiguous references to the normal channel workflow.
export async function socialStockReply(raw: string, policy: Policy, db: Reader = prisma) {
  if (!raw.trim() || raw.length > 180 || !policy.enabled || !policy.interpretNames ||
      policy.catalog === "advisor" || behavior(policy).clarification === "review" ||
      protectedInquiry(raw) || matchRule(policy,raw)) return;
  const limit = policy.images && policy.matchPhoto && photoIntent(raw) !== "avoid" &&
    !selected(policy,"stock") && behavior(policy).alternatives === "offer" ? policy.products : 0;
  const q = normalizeRequest(raw);
  const exact = await exactStockGallery(raw.trim(),db,limit);
  if (exact) return exact;
  const codes = gallerySelection(raw) ?? await convertibleFanCodes(q,db);
  if (codes) {
    const reply = await requestedGallery(codes,db,limit);
    return reply.check ? reply : undefined;
  }
  if (!/\d/.test(q) && q.split(" ").length < 3) return;
  const { identities } = await import("./astra-catalog-retrieval");
  const row = unavailableByName(q, await identities());
  if (row) return soldOutByCode(row.code,db,limit);
}

export async function convertibleFanCodes(query: string, db: Reader) {
  const match = /^(?:(?:tienes?|tienen|hay|busco|quiero|fotos? de) )?ventilador(?:es)? (?:con |de )?(?:pedestal )?3 en 1(?:(?: de)? (\d{1,2}) pulgadas?)?$/.exec(query);
  if (!match) return;
  const rows = await db.product.findMany({
    where: { ...salesGuard, name: { contains: "ventilador", mode: "insensitive" } },
    select: { code:true, name:true, stockUnits:true, isVisible:true, unitPrice:true },
    orderBy: [{stockUnits:"desc"}, {code:"asc"}],
  });
  const matches = rows.filter(p => (!match[1] || inches(p.name) === Number(match[1])) && isConvertibleFan(p));
  if (!matches.length) return;
  const available = matches.filter(p => p.isVisible && p.stockUnits > 0 && Number(p.unitPrice) > 1);
  return (available.length ? available : matches).slice(0, webPreviewSize).map(p => p.code);
}

export async function scopedGallery(db:Reader, subject:string|undefined, saved:string|undefined, shown:readonly string[]=[]) {
  if (!subject && !saved) return;
  const rows=await db.product.findMany({where:{AND:[buildSellableProductWhere(),salesGuard]},select:{
    id:true,externalCode:true,isVisible:true,
    code:true,name:true,brand:true,category:true,categoryRef:{select:{name:true}},stockUnits:true,
    unitPrice:true,technicalSpecs:true,
  }, orderBy:[{stockUnits:"desc"},{code:"asc"}]});
  const items=rows.map(row=>({code:row.code, name:getPublicProductName(row.name), brand:row.brand,
    stock:row.stockUnits, category:getReviewedCategoryName(row)||row.categoryRef?.name.trim()||row.category?.trim()||"Otros productos",
    fanTypes:catalogFanTypes(row.name,row.technicalSpecs)}));
  const brands = new Set(items.map(item=>galleryWords(resolveProductBrand(item) ?? "")).filter(Boolean));
  const filter=saved===jblSpeakers ? "tipo|parlante|jbl" : saved ?? resolveGalleryScope(subject!,items,brands);
  const scope=parseGalleryScope(filter);
  if (!scope || !filter) return;
  const seen=new Set(shown.map(catalogPhotoCode));
  async function photosFor(selection:NonNullable<ReturnType<typeof parseGalleryScope>>) {
    const codes=items.filter(p=>matchesGalleryScope(p,selection)).map(p=>p.code)
      .sort((a,b)=>Number(seen.has(a))-Number(seen.has(b)));
    const photos:ProductPhoto[]=[];
    for(let i=0;i<codes.length && photos.length<webPreviewSize;i+=32){
      photos.push(...await verifiedPhotos(codes.slice(i,i+32),db));
    }
    return photos.slice(0,webPreviewSize);
  }
  // Reuse the current products if a spelling correction has no working URL.
  // Never turn a requested brand into a descriptive word or change the family.
  async function correctedAttribute(corrected:string) {
    if (!subject || /\bmarca\b/.test(subject) || scope?.kind !== "tipo" || brands.has(scope.brand)) return;
    const filter=resolveGalleryScope(corrected,items,brands);
    const next=parseGalleryScope(filter);
    if (!filter || !next?.attribute || next.topic !== scope.topic) return;
    const photos=await photosFor(next);
    if (photos.length) return {filter,photos};
  }
  return {filter, photos:await photosFor(scope), catalog:rows, correctedAttribute};
}

type CategoryRow = { code: string; name: string; category: string | null; categoryRef: {name: string} | null };

export function relatedModelCodes(anchor: string, rows: CategoryRow[]) {
  const source = rows.find(row => row.code === anchor);
  if (!source) return [];
  const key = (row: CategoryRow) => catalogKey(getReviewedCategoryName(row) ||
    row.categoryRef?.name.trim() || row.category?.trim() || "Otros productos");
  const category = key(source);
  return [...rows.filter(row => row.code !== anchor && key(row) === category).map(row => row.code), anchor];
}

export async function relatedModelPhotos(anchor: string, db: Reader) {
  const rows = await db.product.findMany({
    where: buildSellableProductWhere(),
    select: { code:true, name:true, category:true, categoryRef:{select:{name:true}} },
    orderBy: [{isFeatured:"desc"},{stockUnits:"desc"},{code:"asc"}],
  });
  const codes = relatedModelCodes(anchor, rows);
  const photos: ProductPhoto[] = [];
  for (let i = 0; i < codes.length && photos.length < webPreviewSize; i += 32) {
    photos.push(...await verifiedPhotos(codes.slice(i, i + 32), db));
  }
  return photos.slice(0, webPreviewSize);
}

export async function verifiedPhotos(codes: string[], db: Reader, { filter, photoRequest = false }: {
  filter?: string; photoRequest?: boolean;
} = {}) {
  if (!codes.length) return [];
  const rows = await db.product.findMany({
    where: {
      AND: [buildSellableProductWhere(), salesGuard, {stockUnits:{gt:0},unitPrice:{gt:1}}],
      code: { in: codes, ...(photoRequest ? { mode: "insensitive" } : {}) },
    },
    select: {
      id: true,
      code: true,
      name: true,
      brand: true,
      category: true,
      technicalSpecs: true,
      localImageUrl: true,
      imageUrl: true,
      unitPrice: true,
      wholesalePrice: true,
      wholesaleMinQty: true,
      media: { where: { type: "IMAGE" }, select: { type: true, url: true }, orderBy: { sortOrder: "asc" } },
    },
  });
  // Preserve punctuation and order. Case can vary in a typed request.
  return codes.flatMap((requested) => {
    const exact = rows.find(p => p.code === requested);
    const matches = !exact && photoRequest ? rows.filter(p => p.code.toUpperCase() === requested.toUpperCase()) : [];
    const row = exact ?? (matches.length === 1 ? matches[0] : undefined);
    if (!row || isAdultAssistantProduct(row) || reviewedArtwork(row)?.conflict || (filter && !inFilter(row, filter))) return [];
    const { code } = row;
    const url = catalogPhotoUrls(code, row)[0];
    if (!url || catalogPhotoCode(url) !== code) return [];
    return [{ code, url }];
  });
}

// Read only official photos. Recheck the cached candidates against the live
// inventory and continue past a missing, ambiguous or withdrawn image.
export async function webCategoryPhotos(filter: string, db: Reader = prisma, shown: readonly string[] = []) {
  if (catalogFilter(filter) !== filter) return [];
  const { identities } = await import("./astra-catalog-retrieval");
  return selectWebCategoryPhotos(filter, await identities(), db, shown);
}

export async function selectWebCategoryPhotos(filter:string, rows:readonly import("./catalog-query").CatalogIdentity[], db:Reader, shown: readonly string[] = []) {
  const previous = new Set(shown.map(catalogPhotoCode));
  const candidates = rows.filter(p => p.isVisible && p.stockUnits > 0 &&
    Number(p.unitPrice) > 1 && printableCode(p.code) && !isAdultAssistantProduct(p) && inFilter(p, filter))
    .sort((a,b) => Number(previous.has(a.code)) - Number(previous.has(b.code)) ||
      Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code));
  const codes = [...new Set(candidates.map(p => p.code))];
  const found: ProductPhoto[] = [];
  for (let i=0; i<codes.length && found.length<webPreviewSize; i+=32) {
    found.push(...await verifiedPhotos(codes.slice(i,i+32), db, { filter }));
  }
  return found.slice(0, webPreviewSize);
}

// Preserve the original choice numbers even when one image is unavailable.
// Never associate an image by its array position.
export function selectionCards(answer: Answer, photos: ProductPhoto[]) {
  const codes = answer.cart.choices;
  if (answer.kind !== "select" || !photos.length || !codes || codes.length < 2 ||
      new Set(codes).size !== codes.length) return [];
  // Only the planner may supply this introduction. Keep the availability
  // disclaimer on the first photo without shifting any numbered option.
  const note=answer.optionNote ?? "";
  if (note && (answer.cart.compare || !answer.text.startsWith(note) || !/^[^\r\n]{1,180}\n$/.test(note))) return [];
  const lines = answer.text.slice(note.length).split("\n");
  const items = lines.filter(line => codes.some(code => line.includes("("+code+")")));
  if (items.length !== codes.length || items.some((line,i) =>
    !line.includes("("+codes[i]+")") || codes.some((c,j)=>i!==j && line.includes("("+c+")")))) return [];
  const last = items.length - 1;
  if (answer.cart.compare) {
    if (lines.length !== 3 || lines[0] !== items[0] || lines[1] !== items[1]) return [];
  } else if (lines.length !== codes.length + 2 ||
    lines[0] !== "¿Cuál prefieres?" || lines.at(-1) !== "Responde con el número de opción." ||
    items.some((line,i)=>!line.startsWith((i+1)+". "))) return [];
  return items.map((line,i)=>({
    code:codes[i],
    photo:photos.find(p=>p.code===codes[i]),
    text:(i===0 ? note : "") + (answer.cart.compare ? (i+1)+". " : "") + line +
      (i===last ? "\n"+(answer.cart.compare ? lines.at(-1) : "¿Cuál prefieres? Responde con el número de opción.") : ""),
  }));
}

export function savedProductPhotos(value: unknown): ProductPhoto[] {
  if (!Array.isArray(value) || !value.length || value.length > 5) return [];
  const photos: ProductPhoto[] = [];
  for (const p of value) {
    if (!p || !printableCode(p.code) || typeof p.url !== "string" || catalogPhotoCode(p.url) !== p.code)
      return [];
    photos.push({ code: p.code, url: p.url });
  }
  return photos;
}

// A single image and caption keep the offer and next customer reply in one
// provider message. The comparison sheet labels each photo with its own SKU.
export async function salesPhotoFile(photos: ProductPhoto[], read = catalogFile) {
  const verified = savedProductPhotos(photos);
  if (!verified.length) throw Error("Galería inválida");
  if (verified.length === 1) return read(verified[0].code, verified[0].url);
  const cols = verified.length === 2 || verified.length === 4 ? 2 : 3;
  const size = cols === 2 ? 700 : 510;
  const overlays: { input: Buffer; left: number; top: number }[] = [];
  for (const [i, p] of verified.entries()) {
    const file = await read(p.code, p.url);
    const thumb = await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 32000000 })
      .resize(size - 16, size - 16, { fit: "contain", background: "white" })
      .jpeg()
      .toBuffer();
    const left = (i % cols) * size,
      top = Math.floor(i / cols) * (size + 60);
    const label = Buffer.from(
      '<svg width="' +
        size +
        '" height="56" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#153960"/><text x="50%" y="39" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-weight="bold" font-size="' +
        Math.min(34, Math.floor((size - 16) / p.code.length)) +
        '" fill="white">' +
        p.code +
        "</text></svg>",
    );
    overlays.push({ input: thumb, left: left + 8, top: top + 8 }, { input: label, left, top: top + size });
  }
  const jpeg = await sharp({
    create: {
      width: size * cols,
      height: (size + 60) * Math.ceil(verified.length / cols),
      channels: 3,
      background: "white",
    },
  })
    .composite(overlays)
    .jpeg({ quality: 90 })
    .toBuffer();
  return new File([new Uint8Array(jpeg)], "Superbot-modelos.jpg", { type: "image/jpeg" });
}
