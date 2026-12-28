import test from "node:test";
import assert from "node:assert/strict";
import { inboxMessages, webContactSchema, webIdentity } from "./web-inbox";

test("la referencia pública identifica el chat sin revelar el enlace de acceso", () => {
  const id = "c56792dd-a07f-43b9-8135-c2bfafc4b26b";
  const first = webIdentity(id, "a");
  assert.match(first.code, /^WEB-[A-F0-9]{10}$/);
  assert.ok(!JSON.stringify(first).includes(id));
  assert.deepEqual(first, webIdentity(id, "b"));
  assert.notEqual(first.conversationId, webIdentity("otro", "a").conversationId);
  assert.notEqual(webIdentity(null, "a").conversationId, webIdentity(null, "b").conversationId);
});

test("el chat exige nombre y celular y unifica formatos de un mismo número", () => {
  const name = "María Pérez";
  assert.ok(!webContactSchema.safeParse({ name }).success);
  for (const phone of ["987 654 321", "+51 (987) 654-321", "51987654321"]) {
    assert.equal(webContactSchema.parse({ name, phone }).phone, "+51987654321");
  }
  assert.equal(webContactSchema.parse({ name, phone: "+1 202 555 0100" }).phone, "+12025550100");
  for (const phone of ["", " ", null, "0", "hola", "+51 555", "123456789", "9".repeat(32)]) {
    assert.ok(!webContactSchema.safeParse({ name, phone }).success);
  }
  for (const invalid of ["", " ", "123", "Chat Web", "Chat", "Visitante web", "WEB-123456789A", "Sin nombre", "<script>"]) {
    assert.ok(!webContactSchema.safeParse({ name: invalid, phone: "912345678" }).success);
  }
  assert.ok(!webContactSchema.safeParse({ name, phone: "912345678", verified: true }).success);
  assert.ok(!webContactSchema.safeParse({ name: "<script>" }).success);
});

test("reimportar mantiene los IDs, el orden y los precios mostrados sin exponer el estado privado", () => {
  const row = {
    id: "l1", sessionId: "privado", userMessage: "audífonos", finalReply: "Mira estos",
    createdAt: new Date(), replyPayload: { webState: { secret: true }, products: [
      { code: "A1", name: "Auricular", unitPrice: "S/ 30.00", imageUrl: "/uploads/products/a1.webp", sourceImageUrl: "privado" },
      { code: "A2", name: "Otro", imageUrl: "https://otro.example/imagen" },
    ] },
  };
  assert.deepEqual(inboxMessages({ ...row, intent: "web-contact", userMessage: "Compartí mis datos de contacto." }, "chat"), []);
  const result = inboxMessages(row, "chat");
  assert.deepEqual(result.map(m => m.senderType), ["CUSTOMER", "BOT"]);
  assert.deepEqual(result, inboxMessages(row, "chat"));
  assert.ok(result[0].id! < result[1].id!);
  assert.match(JSON.stringify(result), /30\.00/);
  assert.match(JSON.stringify(result), /a1\.webp/);
  assert.doesNotMatch(JSON.stringify(result), /otro\.example|privado|webState/);
  assert.equal(inboxMessages({ ...row, finalReply: null }, "chat").length, 1);
});
