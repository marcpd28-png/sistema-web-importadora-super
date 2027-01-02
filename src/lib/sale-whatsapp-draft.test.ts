import assert from "node:assert/strict";
import { test } from "node:test";
import type { AstraProof } from "@prisma/client";
import { operationKey } from "./astra-settlement";
import { draftPacket, matchingProof, verifiedReference } from "./sale-whatsapp-draft";
import nextHeaders from "next/headers";
import { GET } from "../app/api/admin/ventas/whatsapp/route";

const key = operationKey("AB-123456");
const proof = (operation = "AB123456", amountCents = 3500): AstraProof => ({
  id: "a", orderId: "b", channel: "WEB", conversationId: "x", messageId: "shop:photo-mock:0",
  attachmentId: "", receivedAt: new Date(), inspectedAt: null, kind: "IMAGE", detectedMethod: "YAPE",
  receiptDetails: { operation, amountCents, bank: null, date: null, time: null, store: true },
});
test("Solo la referencia verificada sirve para un borrador", () => {
  assert.equal(verifiedReference(key, "Abono verificado en YAPE · Operación AB-123456", []), "AB-123456");
  assert.equal(verifiedReference(key, "· Operación CD888888", [proof("CD888888")]), null);
  assert.equal(verifiedReference(key, "", [proof()]), "AB123456");
});
test("No elige archivos al azar aunque coincida el monto", () => {
  assert.equal(matchingProof([proof("CD888888")], key, 3500), null);
  assert.equal(matchingProof([proof(), proof()], key, 3500), null);
  const disputed = proof();
  disputed.receiptDetails = { operation:"AB123456", bank:null, date:null, time:null, store:false, amountCents:null, conflict:true };
  assert.equal(matchingProof([disputed], key, 3500), null);
  assert.equal(matchingProof([proof()], key, 3400), null);
  assert.equal(matchingProof([proof(), proof("CD888888")], key, 3500)?.id, "a");
});
const sale = { id: "b", number: "P125", name: "Cliente\n*Prueba*", phone: "000000000", delivery: "Recojo en tienda",
  total: "35.00", method: "YAPE", operation: "AB123456", channel: "Web", confirmedAt: new Date("2026-12-29T17:00:00Z") };
test("Incluye PDF y foto privados, sin enlaces en el texto ni datos internos", () => {
  const packet = draftPacket({ ...sale, proof: proof(), quote: { id: "web-order-b", quoteNumber: "COTW-01" } });
  assert.equal(packet.files.length, 2);
  assert.equal(packet.files[0].path, "/api/admin/quotes/web-order-b/document");
  assert.equal(packet.files[1].path, "/api/admin/messages/shop%3Aphoto-mock%3A0/media");
  assert.deepEqual(packet.missing, []);
  assert.deepEqual(packet.summary, {
    name: "Cliente Prueba", delivery: "Recojo en tienda", total: "35.00",
    phone: "000000000", method: "Yape", operation: "AB123456", quoteNumber: "COTW-01",
  });
  assert.match(packet.text, /Cliente Prueba/);
  assert.match(packet.text, /Operación · AB123456/);
  assert.doesNotMatch(packet.text, /api|metadata|contactId/);
});
test("Señala los datos que necesitan revisión", () => {
  const packet = draftPacket({ ...sale, proof: null, quote: null, operation: null });
  assert.equal(packet.files.length, 0);
  assert.equal(packet.missing.length, 3);
  assert.equal(packet.summary.operation, null);
  assert.equal(packet.summary.quoteNumber, null);
});

test("La ficha conserva códigos, ceros iniciales, documento y notas sin mezclar datos internos", () => {
  const input = { ...sale, operation: "00001234", quote: { id: "a", quoteNumber: "COTW_20" }, proof: proof("00001234"),
    documentType: "DNI", documentNumber: "00112233", email: "luz_p@example.test",
    delivery: "Delivery · Av. Demo 123 · San Miguel · Ref. puerta 2", note: "Tocar timbre\nsegundo piso",
    items: [{ code: "A_09.", quantity: 2, name: "Cable", tierLabel: "CAJA x 6" }] };
  const result = draftPacket(input);
  for (const field of ["Pedido P125", "COTW_20", "DNI · 00112233", "luz_p@example.test", "Operación · 00001234",
    "puerta 2", "Tocar timbre segundo piso", "2 CAJA x 6 × A_09. · Cable"]) assert.ok(result.text.includes(field), field);
  const large = draftPacket({ ...input, items: Array(150).fill(input.items[0]) });
  assert.ok(large.text.length <= 1000);
  assert.match(large.text, /cantidades en la cotización PDF/);
  assert.ok(large.text.includes(input.delivery));
  assert.ok(large.text.includes(input.operation));
  const long = draftPacket({ ...input, delivery: "Av. " + "x".repeat(1100) + " puerta 3" });
  assert.match(long.text, /puerta 3/);
  assert.match(long.text, /Operación · 00001234/);
});

test("Distingue un comprobante PDF de una cotización ausente", () => {
  const packet = draftPacket({ ...sale, proof: { ...proof(), kind: "PDF" }, quote: null });
  assert.equal(packet.summary.quoteNumber, null);
  assert.deepEqual(packet.missing, ["cotización vigente"]);
  assert.equal(packet.files[0].name, "Comprobante-P125");
  assert.equal(packet.files[0].kind, "PDF");
});
test("Sin sesión administrativa no devuelve la lista ni el detalle", async t => {
  t.mock.method(nextHeaders, "cookies", async () => ({ get: () => undefined }));
  for (const query of ["", "?since=1", "?id=b"]) {
    const response = await GET(new Request("https://example.invalid/api/admin/ventas/whatsapp" + query));
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
});
