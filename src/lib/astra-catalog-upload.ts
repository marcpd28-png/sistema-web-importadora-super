import { photoView } from "./catalog-photo-views";
import { renderPhotoView } from "./catalog-photo-renderer";
import path from "node:path";
import { realpath, readFile } from "node:fs/promises";
import sharp from "sharp";
import { prisma } from "./prisma";
import { catalogPhotoCode, catalogPhotoUrls, getVerifiedLocalProductImageFileName } from "./telegram-product-image";
import { SOCIAL_FILE_LIMIT, uploadSocialFile } from "./social-media";
import { socialRequest } from "./social-inbox";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { salesGuard } from "./astra-eligibility";
import { isAdultAssistantProduct } from "./shop-assistant";

export type CatalogUpload = { path: string; url: string; name: string; size: number; mimeType: string };

// Resolve the exact gallery entry again on the server. Never upload an inbound
// image, a model-generated URL, an obsolete gallery entry or an arbitrary path.
export async function catalogFile(code: string, url: string, reference?: string) {
  if (catalogPhotoCode(url) !== code) throw Error("Referencia inválida");
  const row = await prisma.product.findFirst({
    where: reference ? { ...salesGuard,code,stockUnits:{lte:0},localImageUrl:reference } :
      { code, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 1 } },
    select: {
      code: true,
      category:true,brand:true,
      name: true,
      localImageUrl: true,
      imageUrl: true,
      media: { where: { type: "IMAGE" }, select: { url: true, type: true } },
      unitPrice: true,
      wholesalePrice: true,
      wholesaleMinQty: true,
    },
  });
  if (!row || (reference && (isAdultAssistantProduct(row) || reference!=="/uploads/products/"+url.split("/").at(-1))) ||
      reviewedArtwork(row)?.conflict || !catalogPhotoUrls(code, row).includes(url))
    throw Error("Imagen fuera del catálogo");
  const name = url.split("/").at(-1);
  if (!name || name !== getVerifiedLocalProductImageFileName("/uploads/products/" + name))
    throw Error("Archivo inválido");
  const root = await realpath(path.resolve("public/uploads/products"));
  const view = photoView(name);
  const file = await realpath(path.join(root, view?.source ?? name));
  if (path.dirname(file) !== root) throw Error("Archivo fuera del catálogo");
  const preview = view ? await renderPhotoView(name, await readFile(file)) : undefined;
  const bytes = preview ?? await sharp(file, { limitInputPixels: 32_000_000, failOn: "error" })
    .rotate()
    .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
  if (!bytes.length || bytes.length > SOCIAL_FILE_LIMIT) throw Error("Tamaño inválido");
  return new File([new Uint8Array(bytes)], "Producto-" + code.replace(/[^A-Za-z0-9_-]/g, "-") + ".jpg", {
    type: "image/jpeg",
  });
}
export async function prepareCatalogUpload(code: string, url: string, reference?: string): Promise<CatalogUpload> {
  const file = await catalogFile(code, url, reference);
  return uploadVerifiedFile(file);
}
export async function uploadVerifiedFile(file: File): Promise<CatalogUpload> {
  const saved = await uploadSocialFile(file);
  const raw = await socialRequest<(CatalogUpload & { id: string }) | { data: CatalogUpload & { id: string } }>(
    "/media-library/files/" + saved.mediaFileId,
  );
  const media = "data" in raw ? raw.data : raw;
  if (
    !media ||
    media.id !== saved.mediaFileId ||
    media.size !== file.size ||
    media.name !== file.name ||
    media.mimeType !== file.type ||
    !media.path ||
    !media.url
  )
    throw Error("No se confirmó el adjunto");
  return { name: media.name, path: media.path, url: media.url, mimeType: media.mimeType, size: media.size };
}
