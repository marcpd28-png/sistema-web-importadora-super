import assert from "node:assert/strict";
import test from "node:test";
import { inferShownProductReference, resolveShownProductReference } from "./product-reference";
import { createShopAssistantService, type AssistantProductRecord, type ShopAssistantRepository } from "./shop-assistant";
import { createSuperBotService } from "./super-bot";

const loona: AssistantProductRecord = { id: "loona", code: "N1452", slug: "loona", name: "SQ MINI ROBOT INTELIGENTE Loona", description: "Robot mascota", brand: null, category: "Robots", unitPrice: 2499, wholesalePrice: 2499, wholesaleMinQty: 3, boxPrice: null, unitsPerBox: null, stockUnits: 1, isVisible: true };
const second = { ...loona, id: "second", code: "N9999", name: "Otro robot", unitPrice: 100 };
const matched = async () => ({ status: "matched" as const, code: "N1452", confidence: .98 });
function repository(products = [loona], infer = matched): ShopAssistantRepository {
  return {
    getBaseData: async () => ({ settings: { businessName: "Test", currencySymbol: "S/", supportHours: "", messengerUrl: "https://m.me/example" }, categories: [] }),
    findProductByCode: async code => products.find(p => p.code === code) ?? null,
    searchVisibleProducts: async () => [],
    inferProductReference: infer,
    getFeaturedProducts: async () => [], getCategoryProducts: async () => [], getRelatedProducts: async () => [],
  };
}

test("an unambiguous price reference uses the displayed identity without AI", async () => {
  for (const message of ["precio", "presio de ese", "cuanto cuesta", "precio de la imagen"]) {
    const result = await resolveShownProductReference({ message }, [loona]);
    assert.equal(result?.code, "N1452", message);
  }
});

test("multiple shown products ask which one rather than guessing a price", async () => {
  const answer = createShopAssistantService(repository([loona, second]));
  const result = await answer({ message: "cuanto cuesta", shownProductCodes: ["N1452", "N9999"] });
  assert.equal(result.meta?.intent, "product_clarification");
  assert.equal(result.searchClarification?.length, 2);
  assert.equal(result.products, undefined);
});

test("only confident identities within the shown shortlist may resolve", async () => {
  for (const decision of [
    { status: "matched" as const, code: "INVENTED", confidence: 1 },
    { status: "matched" as const, code: "N1452", confidence: .5 },
    { status: "unrelated" as const, code: null, confidence: 1 },
  ]) {
    assert.equal(await resolveShownProductReference({ message: "precio de petbot" }, [loona], async () => decision), null);
  }
});

test("provider failure is safe and does not invent an identity", async () => {
  assert.equal(await resolveShownProductReference({ message: "precio petbot" }, [loona], async () => { throw new Error("timeout"); }), null);
});

test("named follow-ups and spelling variants use current catalogue facts and retain price text", async () => {
  for (const message of ["Precio de la petbot", "Loona pet bot", "presio de lona", "cuanto cuesta ese"]) {
    let composed = false;
    const answer = createSuperBotService({
      answerShopAssistant: createShopAssistantService(repository()),
      composeLiveReply: async input => { composed = true; return { ...input.verifiedReply, text: "Mira las opciones" }; },
    });
    const result = await answer({ message, shownProductCodes: ["N1452"] });
    assert.equal(result.contextProductCode, "N1452", message);
    assert.match(result.text, /2[,.]?499/, message);
    assert.equal(composed, false, "price must not disappear during composition");
  }
});

test("a newly unavailable product is never offered for sale from stale shown codes", async () => {
  const answer = createShopAssistantService(repository([{ ...loona, stockUnits: 0 }]));
  const result = await answer({ message: "precio de ese", shownProductCodes: ["N1452"] });
  assert.match(result.text, /no.*stock|no.*disponible/i);
  assert.equal(result.products, undefined);
});

test("price is reread from repository rather than recalled from history", async () => {
  const answer = createShopAssistantService(repository([{ ...loona, unitPrice: 2600, wholesalePrice: null }]));
  const result = await answer({ message: "precio", shownProductCodes: ["N1452"], recentMessages: [{ role: "assistant", text: "Loona cuesta 2499" }] });
  assert.match(result.text, /2[,.]?600/);
  assert.doesNotMatch(result.text, /2[,.]?499/);
});

test("reference inference handles structured API output and does not pass prices to the model", async () => {
  const result = await inferShownProductReference({ message: "Loona pet bot" }, [loona], {
    enabled: true, apiKey: "test",
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      assert.equal(request.model, "gpt-6.3-astra");
      assert.deepEqual(request.reasoning, { effort: "medium" });
      assert.equal(request.store, false);
      assert.equal(request.input.includes("2499"), false);
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ status: "matched", code: "N1452", confidence: .99 }) }] }] });
    },
  });
  assert.equal(result?.code, "N1452");
});


test("a recognized image with a price question quotes the current matched SKU", async () => {
  const answer = createSuperBotService({
    matchProductImage: async () => ({ status: "matched", product: { code: "N1452", name: "Loona" }, productIsSellable: true } as never),
    answerShopAssistant: createShopAssistantService(repository()),
    composeLiveReply: async input => input.verifiedReply,
  });
  const reply = await answer({ message: "precio de este", imageDataUrl: "data:image/png;base64,test" });
  assert.equal(reply.contextProductCode, "N1452");
  assert.match(reply.text, /2499/);
});

test("an uncertain image cannot trigger a price quote", async () => {
  let queried = false;
  const answer = createSuperBotService({
    matchProductImage: async () => ({ status: "unmatched" } as never),
    answerShopAssistant: async () => { queried = true; return { text: "unexpected" }; },
    composeLiveReply: async input => input.verifiedReply,
  });
  const reply = await answer({ message: "precio", imageDataUrl: "data:image/png;base64,test" });
  assert.equal(queried, false);
  assert.equal(reply.products, undefined);
});

test("quantity prices remain per SKU for 1, 2 and 3 units", async () => {
  const item = { ...loona, stockUnits: 10, unitPrice: 100, wholesalePrice: 80 };
  const answer = createShopAssistantService(repository([item]));
  for (const [quantity, total] of [[1, 100], [2, 200], [3, 240]]) {
    const reply = await answer({ message: `precio de ${quantity} unidades`, productContextCode: item.code });
    assert.match(reply.text, new RegExp(`Total estimado por ${quantity}: S/ ${total}\\.00`));
  }
});

test("a greeting or purchase-interest phrase does not hide an explicit price question", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: createShopAssistantService(repository()),
    composeLiveReply: async input => input.verifiedReply,
  });
  for (const message of ["hola presio de petbot", "me interesa, cuanto cuesta la petbot"]) {
    const result = await answer({ message, shownProductCodes: ["N1452"] });
    assert.equal(result.contextProductCode, "N1452");
    assert.match(result.text, /2499/);
    assert.doesNotMatch(result.text, /yape|plin/i);
  }
});
