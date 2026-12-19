import assert from "node:assert/strict";
import test from "node:test";
import { companionRequest, companionAnswer } from "./astra-catalog-context";
import { interpretCategory } from "./astra-catalog-retrieval";
import { defaults } from "./astra-policy";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

const robot = (code: string, model: string, sellable = true) => ({
  code, name: "(" + code + ") SQ MINI ROBOT INTELIGENTE " + model, sellable,
  card: { code, name: model, stockUnits: sellable ? 3 : 0, unitPrice: sellable ? "S/ 210.00" : "S/ 901.00" } as ShopAssistantProductCard,
});
const inventory = async () => [robot("A01", "Loona"), robot("A02", "EMO1"), robot("A03", "Eilik", false)];

test("popular names find the companion family without confusing a vacuum or pet feeder", async () => {
  for (const input of ["robots mascotas", "¿Qué robot mascota tienen?", "mascotas robóticas", "robot de compañía"]) {
    const result = await companionAnswer(input, defaults, inventory);
    assert.deepEqual(result?.facts.products?.map(p => p.code), ["A01", "A02"]);
    assert.match(result!.facts.text, /Loona/);
  }
  for (const input of ["robot aspiradora", "dispensador para mascota", "mascota inteligente", "no quiero el robot mascota", "robot de cocina"]) {
    assert.equal(companionRequest(input), null);
  }
  assert.equal(await companionAnswer("robot mascota", { ...defaults, interpretNames: false }, inventory), null);
});

test("Eilik is a specific model, not another robot. Re-read availability before quoting it", async () => {
  for (const input of ["Eilik", "¿cuánto cuesta el robot elik?", "Eilik o EMO"]) {
    const result = await companionAnswer(input, defaults, inventory);
    assert.match(result!.facts.text, /No tengo stock confirmado de Eilik/);
    assert.doesNotMatch(result!.facts.text, /901/);
    assert.match(result!.facts.text, /EMO1/);
    assert.ok(!result?.facts.products?.some(p => p.code === "A03"));
  }
  const item = await companionAnswer("precio Eilik", defaults, async () => [robot("A01", "Loona"), robot("A03", "Eilik")]);
  assert.equal(item?.facts.contextProductCode, "A03");
  assert.match(item!.facts.text, /3 unidades/);
  assert.doesNotMatch(item!.facts.text, /Loona/);
});

test("category reasoning can only suggest an existing high-confidence category", async () => {
  for (const [category, confidence, expected] of [[0, .95, "Robots de compañía"], [1, .98, null], [0, .49, null], [-1, 1, null]] as const) {
    const result = await interpretCategory("compañero de escritorio", ["Robots de compañía"], async (_, opts) => {
      const body = JSON.parse(String(opts?.body));
      assert.equal(body.store, false);
      assert.equal(body.reasoning.effort, "medium");
      return Response.json({ status: "completed", output_text: JSON.stringify({ category, confidence, intent: "family", terms: [] }) });
    });
    assert.equal(result?.category ?? null, expected);
  }
});
