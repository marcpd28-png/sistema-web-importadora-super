import sharp from "sharp";
import { inFilter } from "./astra-brief-offer";
import { catalogFilter, webPreviewSize, parseGalleryScope, jblSpeakers } from "./astra-catalog-search";
import { matchesGalleryScope, resolveGalleryScope, galleryWords } from "./web-gallery-scope";
import { getPublicProductName } from "./product-name";
import { resolveProductBrand } from "./product-discovery";
import { catalogFanTypes } from "./astra-attribute-search";
import { getReviewedCategoryName } from "./storefront-taxonomy";
import { catalogKey } from "./web-catalog";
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

// A photo request is not a reservation. Keep the inventory stable only while
// writing the WEB reply, never across a network upload or an AI call.
export async function lockWebPhotoStock(tx: Prisma.TransactionClient, photos: ProductPhoto[]) {
  const codes = [...new Set(photos.map(p => p.code))];
  if (!codes.length) return true;
  const rows = await tx.$queryRaw<{code:string}[]>`
    SELECT code FROM "Product" WHERE code IN (${Prisma.join(codes)})
      AND "isVisible" AND "stockUnits" > 0 AND "unitPrice" > 1
    ORDER BY code FOR SHARE`;
  return rows.length === codes.length;
}

// Hidden does not mean sold out. Only a confirmed zero permits the notice.
async function soldOutCodes(codes: string[], db: Reader) {
  const rows = await db.product.findMany({
    where: { ...salesGuard, code: { in: codes, mode: "insensitive" } },
    select: { code: true, name: true, category: true, brand: true, stockUnits: true },
  });
  return codes.flatMap(code => {
    const matches = rows.filter(row => row.code.toUpperCase() === code.toUpperCase());
    const row = matches.find(row => row.code === code) ?? (matches.length === 1 ? matches[0] : undefined);
    return row && row.stockUnits <= 0 && printableCode(row.code) && !isAdultAssistantProduct(row) ? [row.code] : [];
  });
}

function soldOutNotice(empty: string[], withPhotos = false, unconfirmed = false) {
  const subject = empty.length === 1 ? "El modelo " + empty[0] + " está agotado"
    : "Los modelos " + empty.join(", ") + " están agotados";
  const other = unconfirmed ? " No pude confirmar las demás fichas." : "";
  return subject + " por el momento. 😔" + other +
    (withPhotos ? " Te envío las fotos de los modelos disponibles. 📷" : " ¿Te muestro otras opciones con stock? 😊");
}

export async function exactStockNotice(raw: string, db: Reader) {
  // Preserve punctuation in the SKU, including a final period.
  const code = /^[¿¡]?(?:(?:(?:tienes?|tienen|hay|queda)(?: stock)?|stock|precio|cu[aá]nto cuesta|fotos?) (?:de |del |el )?(?:modelo )?)?([a-z][\w.-]*\d[\w.-]{0,48})(?: en stock| disponible)?[?!]*$/i.exec(raw)?.[1];
  if (!code || !printableCode(code)) return;
  const empty = await soldOutCodes([code], db);
  if (empty.length) return soldOutNotice(empty);
}

export async function requestedGallery(codes: string[], db: Reader) {
  const photos = await verifiedPhotos(codes, db, { photoRequest: true });
  const missing = codes.filter(code => !photos.some(p => p.code.toUpperCase() === code.toUpperCase()));
  if (!missing.length) return { photos, text: "Fotos del catálogo" };
  const empty = await soldOutCodes(missing, db);
  if (empty.length) return { photos, text: soldOutNotice(empty, !!photos.length, empty.length < missing.length) };
  return { photos, text: photos.length
    ? "Te envío las fichas que pude verificar. Por ahora no tengo fotos disponibles de todos los modelos que pediste."
    : "Por ahora no tengo fotos disponibles de los modelos que pediste." };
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
