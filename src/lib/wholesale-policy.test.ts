import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../app/api/shop-assistant/route";
import { normalizeQuoteLineInputs, prepareQuoteLines } from "./quote-pricing";
import { rockyInformationReply } from "./rocky-engine";
import { generateDecision } from "./rocky-ai/provider";
import { renderDecision } from "./rocky-ai/policy";
import { wholesaleInquiry, wholesaleRule } from "./wholesale-policy";

test("el chat informa el mínimo por código desde la primera consulta y en repreguntas", async () => {
  for (const message of [
    "3 productos del mismo tipo para el precio mayorista ?",
    "Hola, ¿a partir de cuántas unidades venden al por mayor?",
    "¿Puedo mezclar modelos para comprar al por mayor?",
    "Si compro 2 de uno y 1 de otro, ¿me dan precio mayorista?",
    "¿Los tres productos deben ser iguales para el precio mayorista?",
    "¿Y por mayor?", "Precio x mayor", "¿Precios mayoristas?",
  ]) {
    for (const recentMessages of [[], [{ role: "assistant", text: "¡Hola!" }]]) {
      const response = await POST(new Request("http://localhost/api/shop-assistant", {
        method: "POST", body: JSON.stringify({ message, recentMessages }),
      }));
      assert.equal(response.status, 200);
      const { text } = await response.json();
      assert.match(text, /precio mayorista aplica desde 3 unidades del mismo modelo y código/i, message);
      assert.match(text, /No se pueden combinar productos distintos/);
      assert.doesNotMatch(text, /S\/|Total|pedido confirmado/);
    }
  }
});

test("dos unidades de un código y una de otro mantienen la tarifa unitaria", () => {
  const products = ["A100", "B100"].map(code => ({
    id: code, code, name: "Modelo " + code, externalId: null, externalCode: null, isVisible: true,
    unitPrice: 10, wholesaleMinQty: 3, wholesalePrice: 8, unitLabel: "unidad", stockUnits: 10,
    boxPrice: null, unitsPerBox: null,
  }));
  const quote = (code: string) => prepareQuoteLines({
    products, requestedItems: normalizeQuoteLineInputs([{ code: "A100", quantity: 2 }, { code, quantity: 1 }]),
  });
  assert.deepEqual(quote("B100").map(line => line.unitPrice), [10, 10]);
  assert.deepEqual(quote("A100").map(line => line.unitPrice), [8]);
});

test("las consultas de producto conservan al asesor y no se cambia el tema en reclamos y pagos", () => {
  const reply = rockyInformationReply("¿Precio mayorista del HY300?");
  assert.ok(reply.includes(wholesaleRule));
  assert.match(reply, /asesor/);
  const combined = rockyInformationReply("¿Venden por mayor y hacen envíos a provincia?", true);
  assert.ok(combined.includes(wholesaleRule));
  assert.match(combined, /Shalom/);
  for (const message of ["¿Precio?", "3 unidades", "ya pagué por mayor", "asesor para precio mayorista", "no quiero comprar por mayor"]) {
    assert.equal(wholesaleInquiry(message), undefined);
    assert.ok(!rockyInformationReply(message).includes(wholesaleRule));
  }
});

test("la consulta del mínimo se resuelve sin inferencia y no se convierte en una compra", async () => {
  const policies = { hours: "", location: "", payment: "", shipping: "", returns: "" };
  const { decision, products } = await generateDecision({
    apiKey: "test", model: "test", maxOutputTokens: 500, policies,
    history: [{ id: "1", text: "¿Son 3 productos iguales para el precio mayorista?", at: "", role: "user" }],
    search: async () => assert.fail(), reserve: async () => assert.fail(), record: async () => assert.fail(),
    transport: async () => assert.fail(),
  });
  assert.equal(decision.intent, "policy");
  assert.equal(renderDecision(decision, products, policies).text, wholesaleRule);
  const item = { id: "p1", name: "Proyector", code: "HY300", stock: 5, price: 100, wholesalePrice: 90, wholesaleMinQty: 3 };
  const quote = { ...decision, intent: "product" as const, productIds: [item.id] };
  for (const [quantity, total] of [[1, 100], [2, 200], [3, 270]]) {
    const { text } = renderDecision({ ...quote, quantity }, [item], policies);
    assert.ok(text.includes("S/ " + total + ".00"));
    assert.match(text, /desde 3 unidades del mismo producto/);
  }
  const fixed = renderDecision(quote, [{ ...item, wholesalePrice: null }], policies);
  assert.match(fixed.text, /mantiene el precio unitario/);
  assert.doesNotMatch(fixed.text, /desde 3/);
  const special = renderDecision({ ...quote, quantity: 3 }, [{ ...item, wholesaleMinQty: 5 }], policies);
  assert.match(special.text, /S\/ 300\.00.*desde 5 unidades del mismo producto/);
});
