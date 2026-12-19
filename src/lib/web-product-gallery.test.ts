import assert from "node:assert/strict";
import test from "node:test";
import { productGalleryItems } from "./web-product-gallery";

const cover = "/uploads/products/cover.webp";
const second = "/uploads/products/side.webp";
const variant = "/uploads/products/green.webp";
const product = {
  localImageUrl: cover, imageUrl: cover,
  media: [
    { type: "IMAGE" as const, url: cover },
    { type: "IMAGE" as const, url: second },
    { type: "VIDEO" as const, url: "/uploads/products/demo.mp4" },
    { type: "VIDEO" as const, url: "https://youtu.be/aBc3DeFgHiJ" },
  ],
  digitalProfile: { status: "PUBLICADA" },
  variants: [{ imageUrl: variant }, { imageUrl: null }],
  videos: [{ provider: "YOUTUBE", videoId: "aBc3DeFgHiJ" }, { provider: "YOUTUBE_SHORTS", videoId: "0123456789A" }],
};
const original = async (src: string) => src;

test("gallery starts with the cover and includes ordered product media and published variants and guides once", async () => {
  assert.deepEqual(await productGalleryItems(product, original), [
    { kind: "photo", src: cover }, { kind: "photo", src: second }, { kind: "photo", src: variant },
    { kind: "video", src: "/uploads/products/demo.mp4" },
    { kind: "youtube", id: "aBc3DeFgHiJ", vertical: false },
    { kind: "youtube", id: "0123456789A", vertical: true },
  ]);
});

test("duplicate files are hidden, including alternate filenames from the ERP", async () => {
  const items = await productGalleryItems(product, async src => src === variant ? cover : src);
  assert.deepEqual(items.filter(m => m.kind === "photo").map(m => m.src), [cover, second]);
});

test("draft and missing sheets do not leak variant images or unpublished videos", async () => {
  for (const digitalProfile of [null, { status: "BORRADOR" }]) {
    const result = await productGalleryItems({ ...product, digitalProfile, media: [] }, async () => assert.fail());
    assert.deepEqual(result, [{ kind: "photo", src: cover }]);
  }
});

test("unsupported sources, placeholders and unsafe player IDs are ignored", async () => {
  const result = await productGalleryItems({ ...product,
    media: [
      { type: "IMAGE", url: "/uploads/products/placeholder.jpg" },
      { type: "IMAGE", url: "//other.example/icon.jpg" },
      { type: "IMAGE", url: "/uploads/products/../a.webp" },
      { type: "VIDEO", url: "javascript:alert(1)" },
      { type: "VIDEO", url: "https://user:token@example.org/test.mp4" },
    ],
    variants: [], videos: [{ provider: "YOUTUBE", videoId: "../test?url" }],
  }, original);
  assert.deepEqual(result, [{ kind: "photo", src: cover }]);
});
