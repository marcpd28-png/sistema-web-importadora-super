import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { catalogPhotoUrls } from "./telegram-product-image";
import { photoCodes, savedProductPhotos, salesPhotoFile, salesPhotos } from "./astra-sales-photos";
import type { Answer } from "./astra-chat-cart";

const a = { code: "V10", url: catalogPhotoUrls("V10", { localImageUrl: "/uploads/products/v10.jpg" })[0] };
const b = {
  code: "V10-AZUL",
  url: catalogPhotoUrls("V10-AZUL", { localImageUrl: "/uploads/products/v10blue.jpg" })[0],
};
const offer: Answer = {
  kind: "select",
  text: "1. Ventilador (V10-AZUL) · S/ 44.00",
  cart: { choices: ["V10", "V10-AZUL"] },
};

test("Solo fotos citadas. Nunca se trata el QR, un mensaje de pago o un comprobante como producto", async () => {
  assert.deepEqual(photoCodes(offer), ["V10-AZUL"]);
  for (const kind of ["notice", "pay", "carton", "stop"] as const)
    assert.deepEqual(photoCodes({ ...offer, kind }), []);
  for (const raw of ["sin fotos", "solo texto", "no me mandes imágenes"])
    assert.deepEqual(await salesPhotos(offer, raw, {}), []);
  assert.deepEqual(await salesPhotos(offer, "el segundo", { noPhotos: true }), []);
  assert.deepEqual(savedProductPhotos([{ ...a, url: b.url }]), []);
  assert.deepEqual(savedProductPhotos([{ ...b, url: "https://invalid.example/file.jpg" }]), []);
  assert.deepEqual(savedProductPhotos([{ ...b, url: "/uploads/documents/payment.jpg" }]), []);
});

test("Una foto conserva el archivo del catálogo y la comparación numera los modelos por código en orden", async () => {
  const reads: string[] = [];
  const read = async (code: string, url: string) => {
    assert.equal(url, code === a.code ? a.url : b.url);
    reads.push(code);
    const pixels = await sharp({
      create: { width: 32, height: 32, channels: 3, background: code === a.code ? "red" : "blue" },
    })
      .jpeg()
      .toBuffer();
    return new File([new Uint8Array(pixels)], code + ".jpg", { type: "image/jpeg" });
  };
  const single = await salesPhotoFile([a], read);
  assert.equal(single.name, "V10.jpg");
  const pair = await salesPhotoFile([b, a], read);
  const pixels = await sharp(Buffer.from(await pair.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(pixels.info.width, 1400);
  const left = (300 * 1400 + 300) * 3;
  assert.ok(pixels.data[left + 2] > 230 && pixels.data[left + 700 * 3] > 230);
  await assert.rejects(salesPhotoFile([{ ...b, url: a.url }], read));
  assert.deepEqual(reads, [a.code, b.code, a.code]);
});

test("La etiqueta y la galería conservan el código exacto del ERP aunque tenga espacios o barras", () => {
  for (const code of [
    "N1262 - SQ",
    "(CE103-BLUE)",
    "O40)",
    "Kaperh 220",
    "(CB-S1C)CB190",
    "O526- WHITE",
    "O938-GRIS/BLANCO",
    "48/12/20TY99",
    "N1177}",
  ]) {
    const ref = { code, url: catalogPhotoUrls(code, { localImageUrl: "/uploads/products/ficha.webp" })[0] };
    assert.deepEqual(photoCodes({ kind: "ask", text: "Modelo (" + code + ")", cart: { choices: [code] } }), [
      code,
    ]);
    assert.deepEqual(savedProductPhotos([ref]), [ref]);
    assert.deepEqual(savedProductPhotos([{ ...ref, code: code + "1" }]), []);
  }
  for (const code of ["N1/../file", "N1</text>", "N2&texto", "N3\n", "N4//x", "(x)@x", ""]) {
    assert.deepEqual(photoCodes({ kind: "ask", text: "(" + code + ")", cart: { choices: [code] } }), []);
  }
});
