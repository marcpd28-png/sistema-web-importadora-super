import assert from "node:assert/strict";
import test from "node:test";
import { receiptBalance } from "./payment-balance";
import { extractReceipt } from "./receipt-fields";

function proof(amountCents: number | null, operation: string | null = "123456") {
  return { receiptDetails: { amountCents, operation, store: true, bank: null, date: null, time: null } };
}

test("Compara con el total completo, incluido el traslado, con precisión de céntimos", () => {
  const read = extractReceipt("Yapeaste S/ 40.00\nOperación 123456");
  assert.deepEqual(receiptBalance(5000, [{ receiptDetails: read?.details }]),
    { review: false, detectedCents: 4000, differenceCents: 1000, repeated: false });
  assert.equal(receiptBalance(5000, [proof(4999, null)])?.differenceCents, 1);
  assert.equal(receiptBalance(5000, [proof(5000)])?.differenceCents, 0);
  assert.equal(receiptBalance(5000, [proof(5100)])?.differenceCents, -100);
});

test("Suma operaciones distintas y cuenta una sola vez los reenvíos", () => {
  assert.deepEqual(receiptBalance(5000, [proof(2000), proof(2000, "123-456"), proof(1000, "234567")]),
    { review: false, detectedCents: 3000, differenceCents: 2000, repeated: true });
});

test("Sin evidencia suficiente no inventa un saldo", () => {
  assert.equal(receiptBalance(5000, []), null);
  for (const list of [[proof(null)], [{ receiptDetails: null }], [proof(0)], [proof(500), proof(600)],
    [proof(1000, null), proof(1000)], [proof(500), proof(null)]]) {
    assert.deepEqual(receiptBalance(5000, list), { review: true });
  }
});
