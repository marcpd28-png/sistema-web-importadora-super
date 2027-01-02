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
    method: "Yape", operationSuffix: "3456", quoteNumber: "COTW-01",
  });
  assert.match(packet.text, /Cliente Prueba/);
  assert.match(packet.text, /Operación · AB123456/);
  assert.doesNotMatch(packet.text, /api|metadata|contactId/);
});
test("Señala los datos que necesitan revisión", () => {
  const packet = draftPacket({ ...sale, proof: null, quote: null, operation: null });
  assert.equal(packet.files.length, 0);
  assert.equal(packet.missing.length, 3);
  assert.equal(packet.summary.operationSuffix, null);
  assert.equal(packet.summary.quoteNumber, null);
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
