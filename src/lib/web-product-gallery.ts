import { isPhotoViewUrl, photoViewUrl } from "./catalog-photo-views";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { getPreferredProductImageUrl, isGenericProductMediaUrl } from "./product-media";
import { getVerifiedLocalProductImageFileName } from "./telegram-product-image";
import { parseYouTubeUrl } from "./youtube";

export type GalleryItem =
  | { kind: "photo"; src: string }
  | { kind: "video"; src: string }
  | { kind: "youtube"; id: string; vertical: boolean };

type GallerySource = {
  localImageUrl: string | null;
  imageUrl: string | null;
  media: { type: "IMAGE" | "VIDEO"; url: string }[];
  digitalProfile: { status: string } | null;
  variants: { imageUrl: string | null }[];
  videos: { provider: string; videoId: string }[];
};

function publicMedia(value: string | null) {
  const src = value?.trim();
  if (!src || /[\\\u0000-\u001f]/.test(src)) return;
  if (/^\/uploads\/products\/[\w.-]+(?:\?[^#]*)?$/.test(src)) return src;
  if (!/^https?:\/\//i.test(src) || !URL.canParse(src)) return;
  const url = new URL(src);
  if (url.username || url.password) return;
  url.protocol = "https:";
  return url.href;
}

// The ERP can store the same photo under a different filename per color.
// Compare only verified local product files, never download a supplied URL.
const hashes = new Map<string, string>();
async function localIdentity(src: string) {
  const file = getVerifiedLocalProductImageFileName(src);
  if (!file) return src;
  const location = path.join(/* turbopackIgnore: true */ process.cwd(), "public", "uploads", "products", file);
  try {
    const info = await stat(location);
    if (!info.isFile() || !info.size || info.size > 20 * 1024 * 1024) return src;
    const key = [file, info.size, info.mtimeMs].join(":");
    const cached = hashes.get(key);
    if (cached) return cached;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(location)) hash.update(chunk);
    const digest = hash.digest("hex");
    if (hashes.size >= 1024) hashes.clear();
    hashes.set(key, digest);
    return digest;
  } catch {
    // The storefront can still serve a missing ERP mirror through its image fallback.
    return src;
  }
}

export async function productGalleryItems(product: GallerySource, identity = localIdentity) {
  const photos = new Set<string>();
  const videos = new Map<string, GalleryItem>();
  function addPhoto(value: string | null) {
    const src = value && isPhotoViewUrl(value) ? value : publicMedia(value);
    if (src && !isGenericProductMediaUrl(src)) photos.add(photoViewUrl(src));
  }
  function youtube(id: string, provider: string) {
    if (/^[\w-]{11}$/.test(id) && ["YOUTUBE", "YOUTUBE_SHORTS"].includes(provider)) {
      videos.set(id, { kind: "youtube", id, vertical: provider === "YOUTUBE_SHORTS" });
    }
  }
  addPhoto(getPreferredProductImageUrl(product));
  if (!product.localImageUrl || product.imageUrl?.startsWith("/uploads/products/")) addPhoto(product.imageUrl);
  for (const media of product.media) {
    if (media.type === "IMAGE") { addPhoto(media.url); continue; }
    const parsed = parseYouTubeUrl(media.url);
    if (parsed) youtube(parsed.videoId, parsed.provider);
    else {
      const src = publicMedia(media.url);
      if (src) videos.set(src, { kind: "video", src });
    }
  }
  // Variants and guides belong to the separately published digital product sheet.
  if (product.digitalProfile?.status === "PUBLICADA") {
    for (const variant of product.variants) addPhoto(variant.imageUrl);
    for (const video of product.videos) youtube(video.videoId, video.provider);
  }
  const items: GalleryItem[] = [];
  const seen = new Set<string>();
  for (const src of photos) {
    const key = photos.size > 1 ? await identity(src) : src;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ kind: "photo", src });
  }
  return items.concat([...videos.values()]);
}
