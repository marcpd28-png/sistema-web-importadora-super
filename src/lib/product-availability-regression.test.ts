import assert from "node:assert/strict";
import test from "node:test";
import { matchesProductQuery } from "./catalog-query";
import { createShopAssistantService, type AssistantProductRecord, type ShopAssistantRepository } from "./shop-assistant";
import { createSuperBotService } from "./super-bot";

const lamp: AssistantProductRecord = {
  id: "lamp", code: "TEST-LAMP", slug: "lampara-antimosquitos",
  name: "Lámpara repelente para mosquito", description: "Lámpara repelente para mosquito",
  brand: null, category: "Hogar", categoryId: null, isVisible: true,
  stockUnits: 4, unitPrice: 19, wholesalePrice: null, wholesaleMinQty: 3,
  boxPrice: null, unitsPerBox: null,
};
const racket = { name: "Raqueta eléctrica antimosquitos" };
const messages = ["Tiene raquetas electricas", "Raqueta electrica mata sancudos", "raquete electrica mata sancudos"];

function repository(): ShopAssistantRepository {
  return {
    getBaseData: async () => ({ settings: { businessName: "Tienda de prueba", currencySymbol: "S/", supportHours: "9-18", messengerUrl: "https://example.com" }, categories: [] }),
    findProductByCode: async () => null,
    searchVisibleProducts: async () => [],
    getFeaturedProducts: async () => [], getCategoryProducts: async () => [], getRelatedProducts: async () => [],
    inspectProductAvailability: async () => ({ kind: "out-of-stock", query: "raqueta electrica antimosquitos", label: "raquetas eléctricas matamosquitos", alternatives: [lamp] }),
  };
}

for (const message of messages) {
  test(`busca el producto con variantes: ${message}`, () => {
    assert.equal(matchesProductQuery(racket, message), true);
    assert.equal(matchesProductQuery({ name: "Raquetas de bádminton con pelotas" }, message), false);
  });
  test(`responde sin stock y ofrece otra clase de producto: ${message}`, async () => {
    let rewrites = 0;
    const answer = createSuperBotService({
      answerShopAssistant: createShopAssistantService(repository()),
      getMessengerUrl: async () => "https://example.com",
      composeLiveReply: async ({ verifiedReply }) => { rewrites++; return { ...verifiedReply, text: "Mira las opciones" }; },
    });
    const reply = await answer({ message });
    assert.match(reply.text, /no tenemos.*stock/i);
    assert.match(reply.text, /alternativa.*lámpara/i);
    assert.match(reply.text, /19/);
    assert.doesNotMatch(reply.text, /no pude identificar|dime el nombre/i);
    assert.equal(reply.products?.[0].code, lamp.code);
    assert.equal(reply.contextProductCode, null);
    assert.equal(reply.meta?.intent, "product-unavailable");
    assert.equal(rewrites, 0);
  });
}

test("sin alternativas responde claramente y no inventa tarjetas", async () => {
  const repo = repository();
  repo.inspectProductAvailability = async () => ({ kind: "out-of-stock", query: "raqueta electrica", label: "raquetas eléctricas", alternatives: [] });
  const reply = await createShopAssistantService(repo)({ message: "tienen raquetas electricas" });
  assert.match(reply.text, /no tenemos.*en stock/i);
  assert.equal(reply.products, undefined);
  assert.doesNotMatch(reply.text, /alternativa|19/);
});

test("la ausencia en catálogo se diferencia del stock agotado", async () => {
  const repo = repository();
  repo.inspectProductAvailability = async () => ({ kind: "absent", query: "impresora laser", label: "impresoras láser", alternatives: [] });
  const reply = await createShopAssistantService(repo)({ message: "tienen impresora laser" });
  assert.match(reply.text, /no tenemos.*disponibles en nuestro catálogo/i);
  assert.doesNotMatch(reply.text, /agotado|en stock/i);
});

test("una falla de consulta no se convierte en afirmación de falta de stock", async () => {
  const repo = repository();
  repo.inspectProductAvailability = async () => { throw new Error("DB unavailable"); };
  await assert.rejects(createShopAssistantService(repo)({ message: "raqueta electrica" }), /DB unavailable/);
});

test("primera consulta y pedido de catálogo conservan la disponibilidad", async () => {
  const answer = createSuperBotService({ answerShopAssistant: createShopAssistantService(repository()), resolveStorefrontCatalogQuery: async () => null, getMessengerUrl: async () => "https://example.com" });
  for (const message of ["Tiene raquetas electricas", "catalogo de raquetas electricas"]) {
    const reply = await answer({ message, isFirstContact: true });
    assert.match(reply.text, /no tenemos.*stock/i);
    assert.ok(reply.prelude);
    assert.equal(reply.meta?.intent, "product-unavailable");
    assert.equal(reply.documents, undefined);
  }
});

test("si la raqueta está disponible se muestra la raqueta sin usar la salida de ausencia", async () => {
  const repo = repository();
  repo.searchVisibleProducts = async () => [{ ...lamp, id: "racket", code: "TEST-RACKET", name: "Raqueta eléctrica antimosquitos" }];
  repo.inspectProductAvailability = async () => { throw new Error("No consultar ausencia después de encontrar stock"); };
  const reply = await createShopAssistantService(repo)({ message: "raquete electrica mata sancudos" });
  assert.equal(reply.products?.[0].code, "TEST-RACKET");
  assert.doesNotMatch(reply.text, /no tenemos/);
});

test("la respuesta de ausencia conserva la búsqueda de alternativas de potencia en catálogos", async () => {
  const queries: string[] = [];
  const found = await createShopAssistantService({ ...repository(), searchVisibleProducts: async () => [lamp] })({ message: "lampara" });
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async () => null,
    answerShopAssistant: async input => {
      queries.push(input.message);
      return queries.length === 1
        ? { text: "Por ahora no tenemos esa potencia disponible", meta: { intent: "product-unavailable" } }
        : found;
    },
  });
  const reply = await answer({ message: "catalogo de lamparas 20 watts" });
  assert.equal(queries.length, 2);
  assert.ok(reply.products?.length);
  assert.match(reply.text, /no tenemos.*exactamente/i);
});
