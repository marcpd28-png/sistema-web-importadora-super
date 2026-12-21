import sharp from "sharp";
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

export async function salesPhotos(answer: Answer, raw: string, prior: Cart) {
  const intent = photoIntent(raw);
  if (intent === "avoid" || (prior.noPhotos && intent !== "request")) return [];
  const codes = photoCodes(answer);
  if (!codes.length) return [];
  const rows = await prisma.product.findMany({
    where: {
      AND: [buildSellableProductWhere(), salesGuard],
      code: { in: codes },
      stockUnits: { gt: 0 },
      unitPrice: { gt: 1 },
    },
    select: {
      id: true,
      code: true,
      name: true,
      brand: true,
      category: true,
      localImageUrl: true,
      unitPrice: true,
      wholesalePrice: true,
      wholesaleMinQty: true,
      media: { where: { type: "IMAGE" }, select: { type: true, url: true }, orderBy: { sortOrder: "asc" } },
    },
  });
  // Only use a current, unambiguous catalog image for a cited SKU.
  const photos = codes.flatMap((code) => {
    const row = rows.find((p) => p.code === code);
    if (!row || isAdultAssistantProduct(row) || reviewedArtwork(row)?.conflict) return [];
    const url = catalogPhotoUrls(code, row)[0];
    if (!url || catalogPhotoCode(url) !== code) return [];
    return [{ code, url }];
  });
  if (intent !== "request" && photos.every((p) => prior.shown?.includes(p.url))) return [];
  // Keep all candidates together for comparisons, even if one is familiar.
  return photos.filter(
    (p) => intent === "request" || answer.kind === "select" || !prior.shown?.includes(p.url),
  );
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
