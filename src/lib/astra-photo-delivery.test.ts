import assert from "node:assert/strict";
import test from "node:test";
import { catalogTitle } from "./astra-catalog-retrieval";
import { galleryQuery } from "./astra-gallery-filter";
import { catalogPhotoUrls } from "./telegram-product-image";
import { photoDelivery } from "./astra-photo-delivery";
import type { Evidence, ShoppingMemory } from "./astra-policy";
import { applyPhotoFilter } from "./astra-sent-photos";

const summary = "Tenemos modelos desde S/ 35.\n• Modelo de mesa desde S/ 35\n¿Qué presupuesto tienes en mente?";
const base = "https://tiendavirtualsuper.com/?";
const gallery = (count: number, shopping: ShoppingMemory = { query: "ventiladores" }): Evidence => ({
  shopping, history: 1, writer: "Catálogo", reason: "", gallerySummary: true, comparison: true,
  products: Array.from({ length: count }, (_, i) => ({ id: String(i), code: "P" + i,
    name: "Ventilador " + i, price: "S/ 35", stock: 2, photo: catalogPhotoUrls("P" + i, { localImageUrl: "/uploads/products/main.jpg" })[0], caption: "Ficha " + i })),
});

test("only pending photos count, including extra views and products with no photo", () => {
  const draft = gallery(20);
  for (const item of draft.products.slice(9)) item.photo = null;
  const [side, box] = catalogPhotoUrls("P0", { localImageUrl: "/uploads/products/side.jpg",
    media: [{ type: "IMAGE", url: "/uploads/products/box.jpg" }] });
  draft.products[0].extraPhotos = [side];
  assert.equal(photoDelivery(summary, draft).evidence, draft);
  draft.products[0].extraPhotos.push(box);
  const result = photoDelivery(summary, draft);
  assert.deepEqual(result.evidence.catalogLink, { url: base + "category=ventiladores", photos: 11 });
  assert.equal(result.evidence.products.length, 20);
  assert.equal(result.evidence.products[0].price, "S/ 35");
  assert.ok(result.evidence.products.every(p => !p.photo && !p.extraPhotos && !p.caption));
  assert.match(result.text, /desde S\/ 35/);
  assert.match(result.text, /presupuesto/);
  assert.equal(result.text.match(/https:/g)?.length, 1);
  assert.doesNotMatch(result.text, /Ficha|•/);
  assert.equal(photoDelivery(summary, applyPhotoFilter({ ...draft, photoIntent: "avoid" })).evidence.catalogLink, undefined);
  // A later quote may have fewer views or more confirmed deliveries.
  const refreshed = photoDelivery(summary, { ...result.evidence, products: gallery(10).products });
  assert.equal(refreshed.evidence.catalogLink, undefined);
  assert.equal(refreshed.text, summary);
  assert.equal(refreshed.evidence.products.filter(p => p.photo).length, 10);
});

test("public categories, exact product filters, budgets and private text", () => {
  assert.equal(galleryQuery("¿Tiene televidosres?"), "televisores");
  const cases: [ShoppingMemory, string][] = [
    [{ query: "televisores" }, "category=televisores"],
    [{ query: "tv" }, "category=televisores"],
    [{ query: "ventilador" }, "category=ventiladores"],
    [{ query: "audifonos" }, "category=audifonos"],
    [{ query: "camaras grabadores seguridad" }, "category=camaras-seguridad"],
    [{ query: "parlantes jbl" }, "q=parlantes%20jbl"],
    [{ query: "parlantes jbl boombox 4", color: "negro" }, "q=parlantes%20jbl%20boombox%204%20negro"],
    [{ query: "ventiladores", max: 80 }, "category=ventiladores&maxPrice=80"],
    [{ query: "audifonos sony", min: 50, max: 250 }, "q=audifonos%20sony&minPrice=50&maxPrice=250"],
  ];
  for (const [memory, expected] of cases) {
    const { text, evidence } = photoDelivery(summary, gallery(11, memory));
    assert.equal(evidence.catalogLink?.url, base + expected);
    assert.ok(text.includes(base + expected));
  }
  for (const query of ["ventiladores&evil=bad", "www.ejemplo.net", "mi correo", "cel 987654321"]) {
    assert.ok(!photoDelivery(summary, gallery(11, { query })).text.includes(encodeURIComponent(query)));
  }
});

test("a single product with more than ten views links to its catalog code", () => {
  const draft = { ...gallery(1), comparison: false, recognized: true, gallerySummary: false };
  draft.products[0].code = "Q10 - AZUL";
  draft.products[0].extraPhotos = Array.from({ length: 10 }, (_, i) => "/side/" + i);
  const { text, evidence } = photoDelivery("Modelo azul · S/ 25", draft);
  assert.equal(evidence.catalogLink?.url, base + "q=Q10%20-%20AZUL");
  assert.match(text, /Modelo azul · S\/ 25/);
  assert.equal(evidence.products[0].photo, null);
});

test("wrapped inventory titles contribute photos without interpreting a second line as a message", () => {
  const row = { code: "N494-SQ", name: "(N494) MORRAL UNISEX _x000D_\r\n FASHION" };
  const normalized = catalogTitle(row);
  assert.equal(normalized.name, "(N494) MORRAL UNISEX FASHION");
  assert.equal(normalized.code, row.code);
  assert.equal(catalogTitle(normalized), normalized);
  for (const line of ["https://example.org", "Precio S/ 123", "Yape 999111222"]) {
    const unsafe = { ...row, name: "MORRAL\n" + line };
    assert.equal(catalogTitle(unsafe), unsafe);
  }
});
