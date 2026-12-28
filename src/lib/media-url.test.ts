import assert from "node:assert/strict";
import test from "node:test";
import { getOptimizedImageUrl } from "./media-url";

test("optimiza imágenes locales de uploads", () => {
  assert.equal(
    getOptimizedImageUrl("/uploads/products/photo.webp", 384),
    "/_next/image?url=%2Fuploads%2Fproducts%2Fphoto.webp&w=384&q=75",
  );
});

test("conserva las imágenes externas del ERP fuera del optimizador restringido", () => {
  assert.equal(
    getOptimizedImageUrl("https://erp.example.com/products/photo.jpg", 384),
    "https://erp.example.com/products/photo.jpg",
  );
});
