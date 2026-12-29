import { photoView } from "./catalog-photo-views";
import { isGenericProductMediaUrl } from "@/lib/product-media";

/**
 * Public image URLs emitted to social adapters must always resolve to
 * this exact route. Keeping the product code in the path lets the route look
 * up the product again instead of trusting a URL supplied by a model or an
 * external catalogue.
 */
export const TELEGRAM_PRODUCT_IMAGE_PATH_PREFIX = "/api/telegram/product-image/";

const PRODUCT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LOCAL_PRODUCT_IMAGE_PATTERN = /^\/uploads\/products\/([A-Za-z0-9][A-Za-z0-9._-]{0,239}\.(?:jpe?g|png|webp))$/i;

export type TelegramProductImageSource = {
  localImageUrl?: string | null;
  imageUrl?: string | null;
  media?: Array<{
    type?: string;
    url: string;
  }>;
};

/** Returns a canonical code only when it is safe as one URL path segment. */
export function normalizeTelegramProductImageCode(value: string | null | undefined) {
  const code = value?.trim() ?? "";
  return PRODUCT_CODE_PATTERN.test(code) ? code : null;
}

// Use an opaque path segment for ERP codes containing spaces or slashes.
// Only the exact local images on the visible record are eligible at delivery.
const galleryPath = "/api/catalogo/fotos/";
const encodedCode = (code: string) => Array.from(new TextEncoder().encode(code), b => b.toString(16).padStart(2, "0")).join("");

function localPhotoCandidates(product: TelegramProductImageSource) {
  return [product.localImageUrl, ...(product.media ?? []).filter(item => item.type === "IMAGE").map(item => item.url), product.imageUrl];
}

export function catalogPhotoUrls(code: string, product: TelegramProductImageSource) {
  if (!code || code.length > 64 || /[\r\n\0]/.test(code)) return [];
  const files = localPhotoCandidates(product)
    .map(getVerifiedLocalProductImageFileName).filter((file): file is string => !!file);
  const prefix = galleryPath + encodedCode(code) + "/";
  return [...new Set(files)].flatMap(file => {
    const view = photoView(file);
    if (view && view.code !== code) return [];
    return [prefix + (view?.alias ?? file)];
  });
}

export function catalogPhotoCode(url?: string | null) {
  if (url?.startsWith(galleryPath)) {
    const [key, file, extra] = url.slice(galleryPath.length).split("/");
    if (extra !== undefined || !/^(?:[a-f0-9]{2}){1,256}$/.test(key) || !file) return null;
    const code = new TextDecoder().decode(Uint8Array.from(key.match(/../g)!, b => parseInt(b, 16)));
    return catalogPhotoUrls(code, { localImageUrl: "/uploads/products/" + file })[0] === url ? code : null;
  }
  if (!url?.startsWith(TELEGRAM_PRODUCT_IMAGE_PATH_PREFIX)) return null;
  const code = normalizeTelegramProductImageCode(url.slice(TELEGRAM_PRODUCT_IMAGE_PATH_PREFIX.length));
  return code && url === TELEGRAM_PRODUCT_IMAGE_PATH_PREFIX + code ? code : null;
}

// A sent photo can outlive the visible catalogue record. Only retry the exact
// public mirror embedded in its canonical URL, never a new cover or raw poster.
export function chatPhotoFallback(url: string) {
  if (!url.startsWith(galleryPath) || !catalogPhotoCode(url)) return null;
  const file = url.split("/").at(-1);
  if (!file || photoView(file)) return null;
  return "/uploads/products/" + file;
}

/**
 * Product photos mirrored by the storefront use a deliberately narrow file
 * name grammar. This prevents the image route from becoming a filesystem
 * proxy, even if a bad catalogue record is ever imported.
 */
export function getVerifiedLocalProductImageFileName(value: string | null | undefined) {
  const raw = value?.trim() ?? "";

  if (!raw || isGenericProductMediaUrl(raw)) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }

  return LOCAL_PRODUCT_IMAGE_PATTERN.exec(decoded)?.[1] ?? null;
}

/** Select only a real local product image; remote originals never qualify. */
export function getVerifiedLocalProductImageFileNameFromProduct(
  product: TelegramProductImageSource,
) {
  for (const candidate of localPhotoCandidates(product)) {
    const fileName = getVerifiedLocalProductImageFileName(candidate);
    if (fileName) return fileName;
  }

  return null;
}

/**
 * Build a relative, own-origin URL only for a catalog product that has a
 * verified local image. The Telegram bridge expands this relative URL to the
 * fixed public storefront host and rejects all other API paths.
 */
export function getTelegramProductImageUrl(
  code: string | null | undefined,
  product: TelegramProductImageSource,
) {
  const normalizedCode = normalizeTelegramProductImageCode(code);

  if (!normalizedCode || !getVerifiedLocalProductImageFileNameFromProduct(product)) {
    return null;
  }

  return `${TELEGRAM_PRODUCT_IMAGE_PATH_PREFIX}${encodeURIComponent(normalizedCode)}`;
}
