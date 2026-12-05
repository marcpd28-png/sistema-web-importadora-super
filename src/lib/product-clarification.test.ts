import assert from "node:assert/strict";
import test from "node:test";
import { createShopAssistantService, type AssistantProductRecord, type ShopAssistantRepository } from "./shop-assistant";
import { matchesProductQuery } from "./catalog-query";
import { groupProductTypes } from "./product-clarification";
import { createSuperBotService } from "./super-bot";

test("family filtering retains projection screens for an ambiguous screen request", () => {
  const projection = { name: "PANTALLA ECRAN PARA PROYECTOR 100 PULGADAS" };
  assert.equal(matchesProductQuery(projection, "pantalla"), true);
  assert.equal(matchesProductQuery(projection, "proyector"), false);
  assert.equal(matchesProductQuery({ name: "Pantalla para proyector 120 pulgadas" }, "pantalla proyector"), true);
  assert.equal(matchesProductQuery({ name: "Pantalla para laptop" }, "pantalla proyector"), false);
  assert.equal(matchesProductQuery({ name: "SOPORTE PARA PANTALLA" }, "pantalla"), false);
});

function product(code: string, name: string, category: string, extra: Partial<AssistantProductRecord> = {}): AssistantProductRecord {
  return { id: code, code, slug: code, name, category, description: name, brand: null, unitPrice: 100, wholesalePrice: 90, wholesaleMinQty: 3, boxPrice: null, unitsPerBox: null, stockUnits: 20, isVisible: true, ...extra };
}
const screens = [
  product("SC101", "Pantalla para proyector 100 pulgadas", "Pantallas"),
  product("SC102", "Pantalla para proyector 120 pulgadas", "Pantallas"),
  product("SC103", "Pantalla para laptop 14 pulgadas", "Pantallas"),
  product("SC104", "Pantalla para carro 9 pulgadas", "Pantallas"),
];
const chargers = [product("CH101", "Cargador para laptop 65W", "Cargadores"), product("CH102", "Cargador para celular 35W", "Cargadores")];
const all = [...screens, ...chargers, product("CH103", "Cargador para carro 20W", "Cargadores")];
function service(rows = all, overrides: Partial<ShopAssistantRepository> = {}) {
  return createShopAssistantService({
    getBaseData: async () => ({ settings: { businessName: "Prueba", currencySymbol: "S/", supportHours: "", messengerUrl: "https://m.me/test" }, categories: [] }),
    findProductByCode: async code => rows.find(p => p.code === code) ?? null,
    searchVisibleProducts: async query => rows.filter(p => p.isVisible !== false && p.stockUnits > 0 && matchesProductQuery(p, query)),
    getFeaturedProducts: async () => rows, getCategoryProducts: async () => rows, getRelatedProducts: async () => [], ...overrides,
  });
}

test("broad screen price asks type before choosing or attaching a product", async () => {
  const reply = await service()({ message: "precio de pantalla" });
  assert.equal(reply.meta?.intent, "product_type_clarification");
  assert.match(reply.text, /proyector/i); assert.match(reply.text, /laptop/i); assert.match(reply.text, /carro/i);
  assert.equal(reply.products?.length ?? 0, 0); assert.equal(reply.contextProductCode ?? null, null);
  assert.doesNotMatch(reply.text, /S\/|mejor opción/);
});
test("general rule also clarifies chargers", async () => {
  assert.equal((await service()({ message: "precio de cargador" })).meta?.intent, "product_type_clarification");
});
test("different sizes of the same use do not need a type question", async () => {
  const reply = await service()({ message: "precio de pantalla para proyector" });
  assert.notEqual(reply.meta?.intent, "product_type_clarification");
  assert.deepEqual(reply.products?.map(p => p.code), ["SC101", "SC102"]);
});
test("known SKU answers price without reasking type", async () => {
  const reply = await service()({ message: "precio", productContextCode: "SC104" });
  assert.equal(reply.products?.[0].code, "SC104"); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("a clarification answer resumes the original product search", async () => {
  const answer = service();
  const question = await answer({ message: "precio de pantalla" });
  const reply = await answer({ message: "para carro", recentMessages: [{ role: "user", text: "precio de pantalla" }, { role: "assistant", text: question.text }] });
  assert.equal(reply.products?.[0].code, "SC104"); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("known use from history survives another price question", async () => {
  const reply = await service()({ message: "precio de pantalla", recentMessages: [{ role: "user", text: "busco pantalla para carro" }, { role: "assistant", text: "La pantalla para carro cuesta S/ 100." }] });
  assert.equal(reply.products?.[0].code, "SC104"); assert.doesNotMatch(reply.text, /qué tipo/i);
});

for (const quantity of [1, 2, 3]) {
  test(`quantity ${quantity} does not resolve product type`, async () => {
    const reply = await service()({ message: `precio de ${quantity} unidades de pantalla` });
    assert.equal(reply.meta?.intent, "product_type_clarification");
  });
  test(`known SKU with quantity ${quantity} keeps correct wholesale threshold`, async () => {
    const reply = await service()({ message: `quiero ${quantity} unidades`, productContextCode: "SC104" });
    assert.equal(reply.products?.[0].code, "SC104");
    assert.match(reply.text, new RegExp(String(quantity * (quantity >= 3 ? 90 : 100))));
    assert.doesNotMatch(reply.text, /qué tipo/i);
  });
}
test("known category does not bypass clarification before card truncation", async () => {
  const reply = await service(all, { getBaseData: async () => ({ settings: { businessName: "Prueba", currencySymbol: "S/", supportHours: "", messengerUrl: "https://m.me/test", botProductCardLimit: 1 }, categories: [{ id: "screens", slug: "pantalla", name: "Pantalla" }] }) })({ message: "precio pantalla" });
  assert.equal(reply.meta?.intent, "product_type_clarification");
});
test("one confirmed image is sufficient context", async () => {
  const reply = await service()({ message: "precio de pantalla", shownProductCodes: ["SC104"] });
  assert.equal(reply.products?.[0].code, "SC104");
});
test("several shown models of the same use do not reopen type selection", async () => {
  const reply = await service()({ message: "precio de pantalla", shownProductCodes: ["SC101", "SC102"] });
  assert.notEqual(reply.meta?.intent, "product_type_clarification");
  assert.deepEqual(reply.products?.map(p => p.code), ["SC101", "SC102"]);
  assert.equal(reply.contextProductCode ?? null, null);
});
test("new product ignores stale SKU and old conversation type", async () => {
  const reply = await service()({ message: "precio de cargador", productContextCode: "SC104", recentMessages: [{ role: "user", text: "pantalla para carro" }] });
  assert.equal(reply.meta?.intent, "product_type_clarification");
  assert.match(reply.text, /cargador/); assert.doesNotMatch(reply.text, /pantalla/);
});
test("short selection stays scoped to screens even if chargers share its use", async () => {
  const answer = service(); const question = await answer({ message: "pantalla" });
  for (const choice of ["para carro", "la de carro", "carro"]) {
    const reply = await answer({ message: choice, recentMessages: [{ role: "user", text: "pantalla" }, { role: "assistant", text: question.text }] });
    assert.deepEqual(reply.products?.map(p => p.code), ["SC104"]);
  }
});
test("clarification stays resolved across the next two turns", async () => {
  const answer = service(); const first = await answer({ message: "precio pantalla" });
  const history = [{ role: "user" as const, text: "precio pantalla" }, { role: "assistant" as const, text: first.text }, { role: "user" as const, text: "para carro" }, { role: "assistant" as const, text: "Estas son las opciones disponibles." }];
  const reply = await answer({ message: "precio", recentMessages: history });
  assert.deepEqual(reply.products?.map(p => p.code), ["SC104"]);
});
test("new topic after clarification does not become an impossible combined query", async () => {
  const reply = await service()({ message: "precio de cargador", recentMessages: [{ role: "user", text: "pantalla" }, { role: "assistant", text: "¿Qué tipo de pantalla buscas: para proyector o para carro?" }] });
  assert.equal(reply.meta?.intent, "product_type_clarification"); assert.match(reply.text, /cargador/);
});
test("out of stock and hidden product types are not offered", async () => {
  const rows = [screens[0], { ...screens[2], stockUnits: 0 }, { ...screens[3], isVisible: false }];
  const reply = await service(rows)({ message: "pantalla" });
  assert.equal(reply.products?.[0].code, "SC101"); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("unknown product is not converted into invented options", async () => {
  const reply = await service()({ message: "precio de producto inexistente" });
  assert.equal(reply.text, ""); assert.equal(reply.products?.length ?? 0, 0);
});
test("a price objection keeps the selected product context", async () => {
  const reply = await service()({ message: "más barato", productContextCode: "SC104" });
  assert.notEqual(reply.meta?.intent, "product_type_clarification");
});
test("single price stays single at three units", async () => {
  const reply = await service([{ ...screens[3], wholesalePrice: null }])({ message: "quiero 3 unidades", productContextCode: "SC104" });
  assert.match(reply.text, /300/); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("different codes cannot combine to satisfy the per-code wholesale threshold", async () => {
  const reply = await service()({ message: "precio de pantalla para proyector", recentMessages: [{ role: "user", text: "quiero 2 unidades de SC103" }] });
  assert.equal(reply.products?.length, 2);
  assert.ok(reply.products?.every(p => (p.recommendedQuantity ?? 1) < 3));
});
test("generic categories with explicit purposes still distinguish cameras", async () => {
  const rows = [product("CA101", "Cámara de seguridad 4K", "Cámaras"), product("CA102", "Cámara fotográfica 4K", "Cámaras")];
  assert.equal((await service(rows)({ message: "precio de cámara" })).meta?.intent, "product_type_clarification");
});
test("uncatalogued families use the same rule without a special keyword list", async () => {
  const rows = [product("AD101", "Adaptador para manguera", "Adaptadores"), product("AD102", "Adaptador para bicicleta", "Adaptadores")];
  assert.equal((await service(rows)({ message: "precio de adaptador" })).meta?.intent, "product_type_clarification");
});
test("known purpose excludes incidental matches from an overly broad category", async () => {
  const rows = [product("AU101", "Pantalla para auto 9 pulgadas", "Accesorios para auto"), product("AU102", "Cámara con pantalla para casco", "Accesorios para auto"), product("AU103", "Pantalla para moto", "Accesorios para auto")];
  const reply = await service(rows)({ message: "precio pantalla para carro" });
  assert.deepEqual(reply.products?.map(p => p.code), ["AU101"]); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("clarification survives the final bot composer without media or a guessed answer", async () => {
  const answer = createSuperBotService({ answerShopAssistant: service(), composeLiveReply: async () => { throw new Error("Clarification must not be rewritten"); } });
  const reply = await answer({ message: "precio de pantalla" });
  assert.equal(reply.meta?.intent, "product_type_clarification");
  assert.equal(reply.products?.length ?? 0, 0);
});
test("known product is not turned into 'which one' by the visual response layer", async () => {
  let composed = false;
  const answer = createSuperBotService({ answerShopAssistant: service(), composeLiveReply: async input => { composed = true; return input.verifiedReply; } });
  const reply = await answer({ message: "precio", productContextCode: "SC104" });
  assert.match(reply.text, /100/); assert.doesNotMatch(reply.text, /cuál buscas|qué tipo/i); assert.equal(composed, false);
});
test("specific catalog request also preserves an unresolved type question", async () => {
  const answer = createSuperBotService({ answerShopAssistant: service(), composeLiveReply: async input => input.verifiedReply, generateCatalogPdfBundle: async () => { throw new Error("Do not generate a PDF before type is clear"); } });
  const reply = await answer({ message: "catálogo de pantallas" });
  assert.equal(reply.meta?.intent, "product_type_clarification"); assert.equal(reply.documents?.length ?? 0, 0);
});
for (const [query, noun, shelves, accessory] of [
  ["robots", "Robot", ["Novedades", "Dispositivos portátiles"], "Cargador para robot"],
  ["drones", "Drone", ["Drones", "Entretenimiento y multimedia", "Periféricos"], "Batería para drone"],
] as const) {
  test(`el catálogo de ${query} de varios departamentos ofrece y adjunta el PDF tras confirmar`, async () => {
    const rows = Array.from({ length: 9 }, (_, i) => product(`MD${101 + i}`, `${noun} modelo ${i + 1}`, shelves[i % shelves.length]));
    if (query === "drones") rows[0] = product("O1006", "DJI FLIP (GL)", "Entretenimiento y multimedia", { description: "Drone DJI" });
    rows.push(product("AC400", accessory, shelves[0]));
    const filename = `catalogo-${query}.pdf`;
    const categories = query === "drones" ? [{ id: "dr", name: "Drones", slug: "drones" }] : [];
    const answer = createSuperBotService({ answerShopAssistant: service(rows, {
      getBaseData: async () => ({ settings: { businessName: "Prueba", currencySymbol: "S/", supportHours: "", messengerUrl: "https://m.me/test" }, categories }),
    }),
      generateCatalogPdfBundle: async request => {
        assert.deepEqual(request.terms, [query]);
        return { productCount: 9, documents: [{ filename, relativeUrl: "/"+filename, absoluteUrl: "https://tiendavirtualsuper.com/"+filename, generated: false, sizeBytes: 1500, productCount: 9 }] };
      } });
    const message = `Hola, catálogo de ${query}`;
    const first = await answer({ message });
    assert.equal(first.meta?.intent, "catalog-discovery");
    assert.match(first.text, /9 productos/);
    assert.match(first.text, /catálogo completo en PDF/);
    assert.ok(first.products?.every(p => p.code !== "AC400"));
    const confirmed = await answer({ message: "Sí, mándame el PDF", recentMessages: [
      { role: "user", text: message }, { role: "assistant", text: first.text },
    ] });
    assert.deepEqual(confirmed.documents?.map(doc => doc.filename), [filename]);
    assert.match(confirmed.text, /9 productos/);
  });
}
test("asking for a person remains a handoff even with a prior type question", async () => {
  const answer = createSuperBotService({ answerShopAssistant: service(), getMessengerUrl: async () => "https://m.me/test", composeLiveReply: async input => input.verifiedReply });
  const reply = await answer({ message: "quiero un asesor", recentMessages: [{ role: "assistant", text: "¿Qué tipo de pantalla buscas: para proyector o para carro?" }] });
  assert.equal(reply.meta?.intent, "human-assistance");
});
test("size selection retains the previously specified product use", async () => {
  const reply = await service()({ message: "la de 120 pulgadas", recentMessages: [{ role: "user", text: "pantalla para proyector" }, { role: "assistant", text: "Hay modelos de 100 y 120 pulgadas." }] });
  assert.deepEqual(reply.products?.map(p => p.code), ["SC102"]); assert.doesNotMatch(reply.text, /qué tipo/i);
});
test("pending clarification invalidates stale adapter product/image context", async () => {
  const reply = await service()({ message: "precio", productContextCode: "SC104", shownProductCodes: ["SC104"], recentMessages: [{ role: "user", text: "precio de cargador" }, { role: "assistant", text: "¿Qué tipo de cargador buscas: para laptop, para celular o para carro?" }] });
  assert.equal(reply.meta?.intent, "product_type_clarification"); assert.match(reply.text, /cargador/); assert.equal(reply.products?.length ?? 0, 0);
});
test("a product noun is not mistaken for a specified accessory use", async () => {
  const rows = [product("CA101", "Cámara de seguridad", "Cámaras"), product("CA102", "Cámara fotográfica", "Fotografía"), product("CA103", "Trípode para cámara", "Accesorios")];
  const reply = await service(rows)({ message: "precio cámara" });
  assert.equal(reply.meta?.intent, "product_type_clarification"); assert.equal(reply.products?.length ?? 0, 0);
  assert.doesNotMatch(reply.text, /para camara/);
  assert.ok(reply.searchClarification?.every(p => p.code !== "CA103"));
  assert.ok(reply.searchClarification?.some(p => p.code === "CA102"));
});
test("equivalent purpose names and compound device names yield useful choices", () => {
  const cameraTypes = groupProductTypes([product("CA101", "Cámara de seguridad 2K", "Cámaras"), product("CA102", "Cámara de vigilancia 4K", "Cámaras")]);
  assert.equal(cameraTypes.length, 1);
  const chargerTypes = groupProductTypes([product("CH104", "Cargador 35W de C a C", "Accesorios para celulares"), product("CH105", "Cargador para smart watch", "Cargadores")]);
  assert.deepEqual(chargerTypes.map(t => t.label), ["para celulares", "para smart watch"]);
});
test("catalog filler words cannot become a type option", () => {
  const groups = groupProductTypes([product("XX101", "Dispositivo para con pantalla", "Equipos"), product("XX102", "Dispositivo de unas piezas", "Equipos")]);
  assert.ok(groups.every(g => !/para con|de unas/.test(g.label)));
});
