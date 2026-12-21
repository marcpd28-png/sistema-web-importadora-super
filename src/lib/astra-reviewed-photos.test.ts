import { test } from "node:test";
import assert from "node:assert/strict";
import { photoViews, photoViewUrl } from "./catalog-photo-views";
import { catalogPhotoCode, catalogPhotoUrls } from "./telegram-product-image";
import { renderPhotoView } from "./catalog-photo-renderer";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { getPreferredProductImageUrl } from "./product-media";
import { productGalleryItems } from "./web-product-gallery";
import { getPublicProductName } from "./product-name";
import { planCart } from "./astra-chat-cart";
import type { Prisma } from "@prisma/client";

for (const v of photoViews) {
  const localImageUrl = "/uploads/products/" + v.source;
  const name =
    v.code === "N88"
      ? "(N88) PLA CONSOLA  20000 JUEGOS MODELO (M8) COLOR VERDE LITE GAMEPAD (M8) 150030"
      : "(N452) TRIPODE + ARO DE LUZ DE 36CM RGB - MJ36 (COD;MJ36)";
  const row = {
    code: v.code,
    localImageUrl,
    name,
    imageUrl: localImageUrl,
    media: [],
    digitalProfile: { status: "PUBLICADA" },
    variants: [],
    videos: [],
  };
  test(v.code + " usa la vista revisada del modelo en la galería, sin tarifas impresas", async () => {
    assert.equal(reviewedArtwork(row)?.conflict, false);
    assert.equal(
      reviewedArtwork({ ...row, name: v.code === "N88" ? "Consola M8" : "Aro MJ36 sin trípode" })?.conflict,
      true,
    );
    const url = photoViewUrl(localImageUrl);
    assert.deepEqual(catalogPhotoUrls(v.code, row), [url]);
    assert.equal(catalogPhotoCode(url), v.code);
    assert.equal(getPreferredProductImageUrl(row), url);
    assert.deepEqual(await productGalleryItems(row), [{ kind: "photo", src: url }]);
    assert.deepEqual(catalogPhotoUrls("otro", row), []);
    assert.equal(catalogPhotoCode(url.replace(v.alias, v.source)), null);
    assert.equal(catalogPhotoCode(url.replace(v.alias, "../" + v.alias)), null);
    await assert.rejects(renderPhotoView(v.alias, Buffer.from("nueva imagen")));
    assert.match(getPublicProductName(name), v.code === "N88" ? /M8 Lite/ : /36 cm con trípode/);
  });
}
test("Ficha técnica publicada y contenido se responden por separado en la venta directa", async () => {
  const p = {
    id: "row",
    code: "N452",
    name: "Aro de luz MJ36",
    stockUnits: 5,
    unitPrice: 35,
    wholesalePrice: 30,
    wholesaleMinQty: 3,
    documents: [],
    technicalSpecs: "- **Diámetro:** 36 cm\n- **Incluye:** Aro RGB y trípode\n- **Conexión:** USB",
    specifications: [
      { name: "Diámetro", value: "36 cm" },
      { name: "Incluye", value: "Aro RGB y trípode" },
      { name: "Conexión", value: "Bluetooth" },
    ],
    digitalProfile: { status: "PUBLICADA" },
  };
  const tx = { product: { findFirst: async () => p } } as unknown as Prisma.TransactionClient;
  const first = await planCart(tx, "WHATSAPP", "Características del N452", "P-1234567890");
  assert.match(first?.text ?? "", /Diámetro 36 cm/);
  assert.doesNotMatch(first!.text, /Bluetooth/);
  const next = await planCart(tx, "MESSENGER", "¿Qué incluye?", "P-1234567890", first?.cart);
  assert.match(next?.text ?? "", /incluye aro RGB y trípode/);
  assert.match(
    (await planCart(tx, "WHATSAPP", "¿qué diámetro tiene?", "P-1234567890", first?.cart))?.text ?? "",
    /36 cm/,
  );
  assert.match(
    (await planCart(tx, "MESSENGER", "qué diámetro tiene el N452", "P-1234567890"))?.text ?? "",
    /36 cm/,
  );
  assert.equal(
    await planCart(tx, "WHATSAPP", "¿cuántos lúmenes tiene?", "P-1234567890", first?.cart),
    undefined,
  );
  p.digitalProfile.status = "BORRADOR";
  assert.equal(await planCart(tx, "WHATSAPP", "Ficha técnica N452", "P-1234567890"), undefined);
});
