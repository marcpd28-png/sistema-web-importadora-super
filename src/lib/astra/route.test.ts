import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../../app/api/shop-assistant/route";
import { rockyInformationReply } from "../rocky-engine";
import { createAstraPost } from "./route-handler";
import type { AssistantProductRecord } from "../shop-assistant";

function request(message: string, extra: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/shop-assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, ...extra }) });
}

test("HTTP handler activates Astra with a simulated catalog and no database writes", async () => {
  const product: AssistantProductRecord = { id: "test", code: "P64", slug: "parlante-test-p64", name: "Parlante de prueba", description: null, brand: null, category: "Audio", unitPrice: 325, wholesalePrice: 299, wholesaleMinQty: 3, boxPrice: null, unitsPerBox: null, stockUnits: 7, isVisible: true };
  const calls: string[] = [];
  const post = createAstraPost({
    advisorUrl: "https://wa.me/51900000000",
    informationReply: rockyInformationReply,
    catalog: {
      getCurrency: async () => "S/",
      findExactProducts: async code => { calls.push(code); return code === "P64" ? [product] : []; },
      searchProducts: async () => { throw new Error("unexpected search"); },
      relatedProducts: async () => [],
      toCard: p => ({ id: p.id, code: p.code, slug: p.slug, name: p.name, brand: p.brand, category: p.category, imageUrl: null, imageAlt: null, unitPrice: "S/ 325.00", unitPriceValue: 325, wholesalePrice: "S/ 299.00", wholesalePriceValue: 299, wholesaleMinQty: 3, unitsPerBox: null, stockUnits: p.stockUnits, availabilityLabel: "Disponible", recommendedQuantity: p.recommendedQuantity }),
    },
  });
  const response = await post(request("Hola, cuanto cuesta P64 por 5 unidades"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json();
  assert.match(data.text, /1495\.00/);
  assert.equal(data.products?.[0].code, "P64");
  assert.deepEqual(calls, ["P64"]);
  const invalid = await post(request(""));
  assert.equal(invalid.status, 400);
});

test("actual storefront endpoint preserves previous quotation response and rejects invalid inputs without database access", async () => {
  const quote = "Hazme una cotización de P64";
  for (const firstTurn of [true, false]) {
    const extra = firstTurn ? {} : { recentMessages: [{ role: "assistant", text: "¿En qué puedo ayudarte?" }] };
    const response = await POST(request(quote, extra));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).text, rockyInformationReply(quote, firstTurn));
  }
  assert.equal((await POST(request(""))).status, 400);
});
