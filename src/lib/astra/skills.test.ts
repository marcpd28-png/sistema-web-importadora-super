import assert from "node:assert/strict";
import test from "node:test";
import { ASTRA_SKILLS, createAstraAssistant, type AstraCatalog } from "./skills";
import type { AssistantProductRecord } from "../shop-assistant";
import { finalizeStoreReply } from "../store-reply-policy";

const advisorUrl = "https://wa.me/51900000000";
const base: AssistantProductRecord = {
  id: "fake-1", code: "P64", slug: "parlante-test-p64", name: "Parlante de prueba", description: null, brand: null,
  category: "Audio", categoryId: "audio", unitPrice: 325, wholesalePrice: 299, wholesaleMinQty: 3, boxPrice: 1400, unitsPerBox: 5, stockUnits: 8, isVisible: true,
};
const alternative = { ...base, id: "fake-2", code: "P65", slug: "parlante-test-p65", name: "Parlante económico de prueba", unitPrice: 90, wholesalePrice: 85, stockUnits: 20 };

function fixture(products: AssistantProductRecord[] = [base, alternative]) {
  const calls: string[] = [];
  const catalog: AstraCatalog = {
    getCurrency: async () => "S/",
    findExactProducts: async code => { calls.push(`exact:${code}`); return products.filter(p => p.code.toUpperCase() === code.toUpperCase()); },
    searchProducts: async query => { calls.push(`search:${query}`); return products.filter(p => p.name.toLowerCase().includes(query.toLowerCase())); },
    relatedProducts: async p => { calls.push(`related:${p.code}`); return products; },
    toCard: (p, currency) => ({ id: p.id, code: p.code, slug: p.slug, name: p.name, brand: p.brand, category: p.category, imageUrl: null, imageAlt: null, unitPrice: `${currency} ${p.unitPrice}`, unitPriceValue: Number(p.unitPrice), wholesalePrice: p.wholesalePrice ? `${currency} ${p.wholesalePrice}` : null, wholesalePriceValue: p.wholesalePrice === null ? null : Number(p.wholesalePrice), wholesaleMinQty: p.wholesaleMinQty, unitsPerBox: p.unitsPerBox, stockUnits: p.stockUnits, availabilityLabel: "Disponible", recommendedQuantity: p.recommendedQuantity }),
  };
  const answer = createAstraAssistant({ catalog, advisorUrl, informationReply: (message, first) => { calls.push(`legacy:${message}:${first}`); return "Respuesta anterior de información general"; } });
  return { calls, answer };
}

test("only five skills configured; quotation request preserves legacy reply and does not read products", async () => {
  assert.deepEqual(ASTRA_SKILLS, ["productos", "precios", "stock", "ventas", "atencion"]);
  const { calls, answer } = fixture();
  const result = await answer({ message: "Hazme una cotización de P64" });
  assert.equal(result.text, "Respuesta anterior de información general");
  assert.deepEqual(calls, ["legacy:Hazme una cotización de P64:true"]);
  assert.equal(result.meta?.intent, "general_information");
  assert.equal(result.products, undefined);
});

test("first message with greeting and short SKU resolves the exact model, price and stock", async () => {
  const { calls, answer } = fixture();
  const result = await answer({ message: "Hola, ¿tienes P64?" });
  assert.deepEqual(calls, ["exact:P64"]);
  assert.match(result.text, /P64/);
  assert.match(result.text, /325\.00/);
  assert.match(result.text, /8 unidades/);
  assert.equal(result.products?.[0].code, "P64");
  assert.equal(result.contextProductCode, "P64");
});

test("wholesale quantity uses verified price and integer cents, 1 and 2 retain retail", async () => {
  const { answer } = fixture();
  for (const [quantity, expected] of [[1, "325.00"], [2, "650.00"], [3, "897.00"], [5, "1495.00"]] as const) {
    const result = await answer({ message: `¿Cuánto cuesta P64 si compro ${quantity} unidades?` });
    assert.match(result.text, new RegExp(expected.replace(".", "\\.")));
    assert.equal(result.products?.[0].recommendedQuantity, quantity);
  }
});

test("explicit quantity follows the selected product, never stale context for another SKU", async () => {
  const { answer, calls } = fixture();
  const result = await answer({ message: "Y para 3 unidades", productContextCode: "P64" });
  assert.match(result.text, /897\.00/);
  const changed = await answer({ message: "Precio P65", productContextCode: "P64" });
  assert.equal(changed.products?.[0].code, "P65");
  assert.deepEqual(calls, ["exact:P64", "exact:P65"]);
});

test("insufficient or zero stock never promises a total or offers an add-to-cart card", async () => {
  const { answer } = fixture([base, { ...alternative, stockUnits: 0 }]);
  const insufficient = await answer({ message: "Precio de 10 unidades P64" });
  assert.match(insufficient.text, /No hay stock suficiente/);
  assert.doesNotMatch(insufficient.text, /en total/);
  assert.equal(insufficient.products, undefined);
  const zero = await answer({ message: "Stock P65" });
  assert.match(zero.text, /no hay stock disponible/);
  assert.equal(zero.products, undefined);
});

test("box prices use published box capacity; never send a misleading unit cart card", async () => {
  const { answer } = fixture();
  const box = await answer({ message: "Precio por caja P64" });
  assert.match(box.text, /1400\.00/);
  assert.match(box.text, /5 unidades/);
  assert.equal(box.products, undefined);
  const two = await answer({ message: "Precio por 2 cajas P64" });
  assert.match(two.text, /No hay stock suficiente/);
  assert.doesNotMatch(two.text, /2800/);
});

test("blocked, hidden, missing, and ambiguous SKU never leak prices or substitute a model", async () => {
  const { answer, calls } = fixture([base, { ...alternative, code: "N00" }, { ...base, id: "hidden", code: "H11", isVisible: false }, { ...base, id: "other", code: "P64" }]);
  for (const code of ["N00", "H11", "NE99", "P64"]) {
    const result = await answer({ message: `Precio código ${code}` });
    assert.equal(result.products, undefined);
    assert.doesNotMatch(result.text, /325\.00/);
  }
  assert.ok(!calls.includes("exact:N00"));
  assert.ok(!calls.some(call => call.startsWith("search:")));
});

test("multiple codes and invalid quantities require clarification without reading catalog", async () => {
  const { answer, calls } = fixture();
  for (const message of ["Precio P64 y P65", "Precio P64 para -2 unidades", "Precio P64 para 1.5 unidades", "Precio P64 para 0 unidades"]) {
    const result = await answer({ message });
    assert.equal(result.products, undefined);
  }
  assert.deepEqual(calls, []);
});

test("recommendations stay within budget, retain valid stock and do not pick an ambiguous product", async () => {
  const { answer, calls } = fixture();
  const recommended = await answer({ message: "Recomiéndame un parlante hasta 100 soles" });
  assert.deepEqual(recommended.products?.map(p => p.code), ["P65"]);
  const question = await answer({ message: "Precio parlante" });
  assert.equal(question.products, undefined);
  assert.deepEqual(question.searchClarification?.map(p => p.code), ["P64", "P65"]);
  assert.deepEqual(calls, ["search:parlante", "search:parlante"]);
});

test("category catalog requests return five images and a complete-category action", async () => {
  const products = Array.from({ length: 6 }, (_, index) => ({ ...base, id: `drone-${index}`, code: `DR-${index}`, name: `Drones ${index}`, category: "Drones", imageUrl: `/drone-${index}.webp` }));
  const { answer } = fixture(products);
  const result = await answer({ message: "catálogo de drones" });
  assert.equal(result.text, "");
  assert.equal(result.imageGallery?.length, 5);
  assert.equal(result.quickActions?.[0]?.label, "Ver categoría completa");
  assert.equal(result.quickActions?.[0]?.href, "/?collection=drones");
});

test("attention and human requests never read catalog; legacy service policy still available", async () => {
  const { answer, calls } = fixture();
  await answer({ message: "Hola" });
  await answer({ message: "Ya pagué P64" });
  await answer({ message: "Quiero un asesor por P64" });
  await answer({ message: "¿Abren el domingo?" });
  assert.deepEqual(calls, ["legacy:¿Abren el domingo?:false"]);
});

test("catalog errors return a human fallback, no speculative prices", async () => {
  const { answer } = fixture([{ ...base, unitPrice: 0 }]);
  const result = finalizeStoreReply(await answer({ message: "Precio P64" }), advisorUrl);
  assert.match(result.text, /no tengo un precio confirmado/);
  assert.equal(result.products, undefined);
  assert.equal(result.quickActions?.[0].href, advisorUrl);
});
