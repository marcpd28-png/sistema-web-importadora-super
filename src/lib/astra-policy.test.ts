import test from "node:test";
import assert from "node:assert/strict";
import { defaults, policySchema } from "./astra-policy";
import { decide, prepareDraft } from "./astra-decision";
import { buildInstructions } from "./astra-instructions";
import { whatsappDraft } from "./whatsapp-draft";
import type { ShopAssistantProductCard } from "./shop-assistant-types";
import { reviewFacts } from "./super-bot";

const config = { ...defaults, corrections: false };
const context = { channel: "MESSENGER" as const, message: "hola", recentMessages: [] };
const unused = async () => assert.fail("unexpected call to external service");

test("owner settings cannot enable transport, inject a channel, exceed limits or supply a static price", () => {
  assert.ok(policySchema.safeParse(defaults).success);
  for (const delta of [
    { channel: "WEB" }, { send: true }, { autoSend: true }, { history: 13 }, { photos: 4 },
    { photos: 3, products: 2 }, { products: 6 }, { products: 0 }, { greeting: "S/ 10" },
    { greeting: "https://example.invalid" }, { location: "pago confirmado" },
    { rules: [{ phrase: "cámara", reply: "A" }, { phrase: "CAMARA", reply: "B" }] },
  ]) assert.ok(!policySchema.safeParse({ ...defaults, ...delta }).success);
});

test("a whole phrase uses the owner's first answer and bypasses generation, with no order or payment overrides", async () => {
  const p = { ...config, rules: [{ phrase: "camara", reply: "¿Qué tipo?" }, { phrase: "Cámara de auto", reply: "Modelo" }] };
  const result = await prepareDraft({ ...context, message: "¿CÁMARA de auto?" }, { findFacts: unused, compose: unused }, p);
  assert.equal(result.status, 200);
  assert.equal(result.text, "¿Qué tipo?");
  assert.match(result.evidence.reason, /camara/);
  for (const message of ["camarada", "ya pagué la cámara", "cancelar pedido de cámara", "reembolso cámara"]) {
    const answer = await decide({ ...context, message }, p, async () => ({ text: "Personal" }));
    assert.equal(answer.facts.text, "Personal");
  }
});

test("only explicit catalog requests can append the official portal", async () => {
  const message = "¿Me pasas tu catálogo?";
  const ask = await decide({ ...context, message }, config, unused);
  assert.match(ask.facts.text, /Generar mi pedido.*Enviar pedido/);
  const portal = { ...config, catalog: "portal" as const };
  const res = await prepareDraft({ ...context, message }, { findFacts: unused, compose: unused }, portal);
  assert.equal(res.status, 200);
  assert.match(res.text, /https:\/\/tiendavirtualsuper\.com\/catalogo\n/);
  assert.doesNotMatch((await decide({ ...context, message: "No quiero el catálogo" }, portal,
    async () => ({ text: "ok" }))).facts.text, /http/);
});

test("the prompt and verified product list obey channel rules, limiting photos to unique local references", async () => {
  const p = { ...config, tone: "formal" as const, photos: 1, products: 2 };
  const products = ["A", "B", "C"].map(code => ({
    name: "Modelo " + code, code, stockUnits: 1, unitPriceValue: 2, unitPrice: "S/ 2.00",
    telegramImageUrl: "/api/telegram/product-image/" + code,
  } as ShopAssistantProductCard));
  const result = await prepareDraft(context, {
    findFacts: async input => {
      assert.equal(input.maxProductCards, 2);
      return { text: "Hay productos", products };
    },
    compose: async input => {
      assert.equal(input.verifiedReply.products?.length, 2);
      assert.equal(input.draftChannel, "MESSENGER");
      const prompt = buildInstructions(true, input.draftChannel, input.style);
      assert.match(prompt, /usted/);
      assert.match(prompt, /No uses emojis/);
      return input.verifiedReply;
    },
  }, p);
  assert.equal(result.status, 200);
  assert.equal(result.evidence.products.filter(x => x.photo).length, 1);
  assert.equal(result.evidence.writer, "Respaldo de la tienda");
  assert.match(result.text, /Modelo A.*S\/ 2\.00/);
  assert.doesNotMatch(result.text, /Modelo C|http/);
});

test("greeting and shipping use configured text, and a payment stays protected", async () => {
  const p = { ...config, greeting: "Buen día", shipping: "¿A qué distrito?" };
  for (const [message, text] of [["Hola", p.greeting], ["¿Hacen envíos?", p.shipping]]) {
    const result = await prepareDraft({ ...context, message }, { findFacts: reviewFacts, compose: unused }, p);
    assert.equal(result.text, text);
  }
  assert.equal((await decide({ ...context, message: "Ya pagué" }, p, reviewFacts)).facts.meta?.intent, "payment");
});

test("a paused channel never generates and history zero excludes prior turns", async () => {
  const latest = { id: "m", direction: "INBOUND", senderType: "CUSTOMER", messageType: "TEXT",
    content: "Hola", createdAt: new Date(), status: "delivered" } as const;
  const target = { channel: "WEB" as const, messageId: "m", conversationId: "c" };
  const deps = {
    enabled: async () => true, readThread: async () => [latest, { ...latest, id: "old", content: "old" }],
    findFacts: reviewFacts, compose: unused,
  };
  assert.equal((await whatsappDraft(target, deps, { ...config, enabled: false })).status, 503);
  const result = await whatsappDraft(target, { ...deps, compose: async input => {
    assert.deepEqual(input.recentMessages, []);
    return { text: "Saludo" };
  } }, { ...config, history: 0 });
  assert.equal(result.status, 200);
});
