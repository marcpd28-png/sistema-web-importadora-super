import { createHash } from "node:crypto";
import sharp from "sharp";

type Preview = { bytes: Uint8Array; contentType: string; etag: string };
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 150;
const TTL = 10 * 60_000;

export function createImagePreviewCache() {
  const cache = new Map<string, { preview: Preview; expiresAt: number }>();
  const pending = new Map<string, Promise<Preview>>();
  let size = 0;
  let running = 0;
  const waiting: (() => void)[] = [];

  async function prepare(load: () => Promise<Response>): Promise<Preview> {
    // Bound downloads and decodes as well as the retained cache.
    if (running >= 2) await new Promise<void>(resolve => waiting.push(resolve));
    else running++;
    try {
      const response = await load();
      if (response.status !== 200 || Number(response.headers.get("content-length")) > MAX_SOURCE_BYTES) {
        await response.body?.cancel();
        throw new Error("Preview unavailable");
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Empty image");
      const chunks: Uint8Array[] = [];
      let length = 0;
      const timeout = setTimeout(() => { void reader.cancel().catch(() => {}); }, 15_000);
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_SOURCE_BYTES) throw new Error("Image too large");
          chunks.push(value);
        }
      } catch (error) { await reader.cancel().catch(() => {}); throw error; }
      finally { clearTimeout(timeout); reader.releaseLock(); }
      const original = Buffer.concat(chunks);
      const image = sharp(original, { limitInputPixels: 24_000_000 });
      const metadata = await image.metadata();
      const formats: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif" };
      const mime = formats[metadata.format || ""];
      if (!mime) throw new Error("Unsupported image");
      // Animated attachments remain animated. Never flatten a GIF/WebP.
      const resized = (metadata.pages || 1) > 1 ? original : await image.rotate().resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true }).webp({ quality: 78, effort: 2 }).toBuffer();
      const keepOriginal = resized.length >= original.length;
      const bytes = new Uint8Array(keepOriginal ? original : resized);
      return { bytes, contentType: keepOriginal ? mime : "image/webp", etag: `"${createHash("sha256").update(bytes).digest("hex")}"` };
    } finally {
      const next = waiting.shift();
      if (next) next(); else running--;
    }
  }

  return async function preview(key: string, load: () => Promise<Response>) {
    const now = Date.now();
    for (const [id, entry] of cache) {
      if (entry.expiresAt <= now) { size -= entry.preview.bytes.length; cache.delete(id); }
    }
    const cached = cache.get(key);
    if (cached) { cache.delete(key); cache.set(key, cached); return cached.preview; }
    const existing = pending.get(key);
    if (existing) return existing;
    if (pending.size >= 16) throw new Error("Preview busy");
    const job = prepare(load).then(result => {
      if (result.bytes.length <= MAX_CACHE_BYTES) {
        while (cache.size && (size + result.bytes.length > MAX_CACHE_BYTES || cache.size >= MAX_CACHE_ENTRIES)) {
          const first = cache.keys().next().value!;
          size -= cache.get(first)!.preview.bytes.length;
          cache.delete(first);
        }
        cache.set(key, { preview: result, expiresAt: Date.now() + TTL });
        size += result.bytes.length;
      }
      return result;
    }).finally(() => { pending.delete(key); });
    pending.set(key, job);
    return job;
  };
}

const processCache = globalThis as typeof globalThis & { socialImagePreview?: ReturnType<typeof createImagePreviewCache> };
export const socialImagePreview = processCache.socialImagePreview ??= createImagePreviewCache();
