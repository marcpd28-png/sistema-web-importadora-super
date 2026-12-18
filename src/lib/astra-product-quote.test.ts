import assert from "node:assert/strict";
import test from "node:test";
import { prepareDraft } from "./astra-decision";
import { channels, defaults } from "./astra-policy";
import { catalogPhotoCode } from "./telegram-product-image";
import { quoteMatch } from "./astra-product-quote";
import { sendWebMessage } from "./web-chat";
import { whatsAppPayload } from "./ycloud-send";
import { createShopAssistantService, mapAssistantProduct, type AssistantProductRecord } from "./shop-assistant";

const name = "(N299) COLCHON INFLABLE PARA AUTO A145 61002";
const product: AssistantProductRecord = {
  id: "p1", slug: "colchon", code: "N299", name, description: name, brand: null,
  category: "Accesorios para autos y motos", localImageUrl: "/uploads/products/n299.webp",
  technicalSpecs: "**Material:** PVC con superficie flocada\n**Carga máxima:** 150 kg",
  unitPrice: 65, wholesalePrice: 55, wholesaleMinQty: 3, stockUnits: 12, unitsPerBox: null, boxPrice: null,
};
const card = mapAssistantProduct(product, "S/");
const context = { message: "Tienes colchón inflable para auto", recentMessages: [{ role: "user" as const, text: "Buen día" }] };
const findFacts = createShopAssistantService({
  getBaseData: async () => ({ categories: [], settings: { businessName: "Tienda", currencySymbol: "S/", supportHours: "", messengerUrl: "" } }),
  findProductByCode: async code => code === product.code ? product : null,
  searchVisibleProducts: async () => [product], getFeaturedProducts: async () => [],
  getCategoryProducts: async () => [], getRelatedProducts: async () => [],
});
const compose = async () => assert.fail("a verified product needs no additional generation");

test("a named product gets one short photo caption in all three private inboxes", async () => {
  for (const channel of channels) {
    const result = await prepareDraft({ channel, ...context }, { findFacts, compose }, defaults);
    assert.equal(result.status, 200);
    assert.equal(result.evidence.recognized, true);
    assert.equal(result.evidence.products[0].id, product.id);
    assert.equal(result.evidence.products[0].photo, "/api/telegram/product-image/N299");
    assert.match(result.text, /^¡Sí! ¿Este es el producto que buscas\?\n/);
    assert.match(result.text, /Colchón inflable para auto A145 61002 \(N299\)/);
    assert.match(result.text, /PVC con superficie flocada/);
    assert.match(result.text, /S\/ 65\.00.*3 unidades.*S\/ 55\.00/);
    assert.equal(result.text.match(/N299/g)?.length, 1);
    assert.ok(result.text.length <= 280);
    assert.doesNotMatch(result.text, /Buen día|https?:|\*\*/i);
  }
});

test("the caption and JPEG use one WhatsApp message, with current tiers and only local catalog photos", () => {
  const evidence = { history: 0, writer: "Tienda", reason: "Producto", products: [] };
  const { text } = quoteMatch(card, evidence, defaults);
  const payload = whatsAppPayload({ type: "IMAGE", content: text, mediaUrl: "/uploads/documents/fixture.jpg",
    requestId: "sample" }, "+15550001111", "+15550002222");
  assert.equal(Reflect.get(payload, "image").caption, text);
  assert.ok(!("text" in payload));
  for (const delta of [{ stockUnits: 1 }, { wholesalePrice: null }, { wholesalePriceValue: 65 }]) {
    assert.doesNotMatch(quoteMatch({ ...card, ...delta }, evidence, defaults).text, /55\.00/);
  }
  const sold = quoteMatch({ ...card, stockUnits: 0 }, evidence, defaults);
  assert.doesNotMatch(sold.text, /¡Sí!|S\//);
  assert.equal(sold.evidence.products[0].photo, null);
  const plain = quoteMatch(card, evidence, { ...defaults, tone: "formal", matchPhoto: false });
  assert.equal(plain.evidence.products[0].photo, null);
  assert.match(plain.text, /que busca\?/);
  assert.equal(quoteMatch({ ...card, telegramImageUrl: "/api/telegram/product-image/N300" }, evidence, defaults).evidence.products[0].photo, null);
});

test("web chat rejects arbitrary images before entering the conversation transaction", async () => {
  assert.equal(catalogPhotoCode(card.telegramImageUrl), card.code);
  for (const mediaUrl of ["https://example.test/a.jpg", "/uploads/documents/file.jpg", "/api/telegram/product-image/../abc",
    "/api/telegram/product-image/N299?x=1", "/api/telegram/product-image/%2e%2e", ""]) {
    assert.equal(catalogPhotoCode(mediaUrl), null);
    await assert.rejects(sendWebMessage("test", { mediaUrl, content: "Foto", requestId: "test", type: "IMAGE" }, "user"), /catálogo/);
  }
});

test("avoid a repeated pitch and keep unrelated prices out of the caption", async () => {
  const result = await prepareDraft({ ...context, channel: "WEB",
    recentMessages: [{ role: "assistant", text: "Colchón para auto (N299)" }] },
    { findFacts, compose: async () => ({ text: "Seguimiento" }) }, defaults);
  assert.equal(result.text, "Seguimiento");
  const evidence = { history: 0, writer: "Tienda", reason: "Producto", products: [] };
  const next = quoteMatch({ ...card, description: "Precio anterior S/ 99.00" }, evidence, defaults);
  assert.doesNotMatch(next.text, /99\.00/);
  assert.match(next.text, /PVC/);
});

test("keep independent replies, clarifications, operational questions and product follow-ups intact", async () => {
  const single = { text: "Verificado", contextProductCode: card.code, products: [card] };
  for (const facts of [
    { ...single, products: [card, { ...card, code: "N300" }] },
    { ...single, meta: { intent: "product-unavailable" } },
    { ...single, meta: { intent: "semantic-alternatives" } },
    { ...single, searchClarification: [{ code: card.code, name }] },
    { ...single, products: [{ ...card, stockUnits: 0 }] },
    { ...single, contextProductCode: null },
  ]) {
    const result = await prepareDraft({ ...context, channel: "WHATSAPP" }, {
      findFacts: async () => facts, compose: async () => ({ text: "Consultar" }),
    }, { ...defaults, products: 1 });
    assert.equal(result.text, "Consultar");
    assert.ok(!result.evidence?.recognized);
  }
  for (const message of ["Ya pagué el N299", "¿Cuánto peso soporta?", "¿Hacen envíos?", "¿Y por mayor?"]) {
    const result = await prepareDraft({ ...context, channel: "WEB", message }, {
      findFacts: async () => single, compose: async () => ({ text: "Respuesta específica" }),
    }, defaults);
    assert.equal(result.text, "Respuesta específica");
  }
});
