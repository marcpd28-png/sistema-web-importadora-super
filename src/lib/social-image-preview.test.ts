import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createImagePreviewCache } from "./social-image-preview";

test("a large photo becomes a small preview and concurrent/repeated requests reuse the result", async () => {
  const raw = Buffer.alloc(1800 * 1200 * 3);
  let seed = 1;
  for (let i = 0; i < raw.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; raw[i] = seed >>> 24; }
  const original = await sharp(raw, { raw: { width: 1800, height: 1200, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  let loads = 0;
  const cache = createImagePreviewCache();
  const load = async () => { loads++; return new Response(original, { headers: { "content-type": "image/jpeg" } }); };
  const [first, second] = await Promise.all([cache("photo", load), cache("photo", load)]);
  assert.equal(loads, 1);
  assert.equal(first, second);
  assert.equal(await cache("photo", load), first);
  assert.equal(loads, 1);
  const metadata = await sharp(first.bytes).metadata();
  assert.equal(metadata.width, 640);
  assert.ok(metadata.height! <= 640);
  assert.equal(first.contentType, "image/webp");
  assert.ok(first.bytes.length < original.length / 4);
  console.log(JSON.stringify({ originalBytes: original.length, previewBytes: first.bytes.length, savedPercent: Math.round(100 * (1 - first.bytes.length / original.length)) }));
});

test("animated images are preserved without flattening; small images are not enlarged", async () => {
  const pixels = Buffer.alloc(10 * 20 * 3);
  for (let i = 0; i < pixels.length; i += 3) pixels[i + (i < pixels.length / 2 ? 0 : 2)] = 255;
  const animated = await sharp(pixels, { raw: { width: 10, height: 20, channels: 3, pageHeight: 10 } }).gif({ delay: [100, 100], loop: 0 }).toBuffer();
  assert.equal((await sharp(animated).metadata()).pages, 2);
  const cache = createImagePreviewCache();
  const result = await cache("animation", async () => new Response(animated));
  assert.deepEqual(Buffer.from(result.bytes), animated);
  assert.equal(result.contentType, "image/gif");
  const small = await sharp({ create: { width: 8, height: 6, channels: 4, background: "transparent" } }).png().toBuffer();
  const preview = await cache("small", async () => new Response(small));
  const info = await sharp(preview.bytes).metadata();
  assert.equal(info.width, 8);
  assert.equal(info.height, 6);
  assert.equal(info.hasAlpha, true);
  assert.ok(preview.bytes.length <= small.length);
});

test("failed, oversized and non-image downloads are not cached and can be retried", async () => {
  const cache = createImagePreviewCache();
  await assert.rejects(cache("bad", async () => new Response(null, { status: 403 })));
  await assert.rejects(cache("large", async () => new Response("x", { headers: { "content-length": String(21 * 1024 * 1024) } })));
  await assert.rejects(cache("bad", async () => new Response("<html>not an image</html>")));
  const original = await sharp({ create: { width: 4, height: 4, channels: 3, background: "blue" } }).png().toBuffer();
  assert.ok((await cache("bad", async () => new Response(original))).bytes.length);
});
