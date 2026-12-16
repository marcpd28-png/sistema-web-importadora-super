import test from "node:test";
import assert from "node:assert/strict";
import { createSuperBotReplyHandler } from "../super-bot-internal-reply";
import { createSuperBotEventStore } from "../super-bot-security";
import { createSuperBotService } from "../super-bot";
import type { ShopAssistantProductCard } from "../shop-assistant-types";
import { FAN_KEY, fanDecision, fanProposal } from "./messenger-fan";

const product = { id: "p1", name: "(N2527) VENTILADOR TORRE MG-0816-V", code: "N2527",
  externalCode: null, brand: null, category: null, isVisible: true, stockUnits: 25,
  unitPrice: 72, wholesalePrice: 62, wholesaleMinQty: 3 };
const messages = ["Hola,Busco ventilador torre", "Indícame el producto", "", "Recibí tu archivo o imagen. Puedo ayudarte a ubicarlo.", "Ventilador torre. ¿Cuál es el precio?"].map((text, i) => ({
  text, role: i % 2 ? "assistant" as const : "user" as const, image: i === 2, id: String(i), at: new Date(i*1000).toISOString(),
}));

const hash = "a".repeat(64);
const image = { hasAttachments: true, message: "", attachmentCount: 1, recentMessages: messages.slice(0, 2) };
const rule = { imageHash: hash, productId: product.id, row: product };
const approved = async () => rule;
const text = (message: string) => ({ message, hasAttachments: false });
const preview = fanProposal("2", messages, hash, product)!;

test("el precio corresponde a la alternativa, no al ventilador de la foto", async () => {
  assert.equal(preview.key, FAN_KEY);
  assert.equal(preview.count, 5);
  assert.match(preview.preview, /Taurus.*foto[^]*otra opción[^]*N2527[^]*S\/ 72.00[^]*S\/ 62.00.*desde 3/);
  assert.equal((await fanDecision(image, hash, approved))?.text, preview.preview);
  assert.equal((await fanDecision({ ...image, message: "¿Precio?" }, hash, approved))?.text, preview.preview);
  for (const message of ["Hola,Busco ventilador torre", "Ventilador de torre. ¿Cuál es el precio?"]) {
    const offer = await fanDecision(text(message), null, approved);
    assert.match(offer!.text, /N2527[^]*S\/ 72/);
    assert.doesNotMatch(offer!.text, /Taurus/);
    assert.equal(offer?.photoCode, undefined);
  }
  const asked = await fanDecision(text("Busco ventilador de torre Taurus"), null, approved);
  assert.match(asked!.text, /Taurus/);
  assert.doesNotMatch(asked!.text, /de tu foto/);
  assert.notEqual(fanProposal("2", messages, hash, { ...product, unitPrice: 82 })?.revision, preview.revision);
  assert.equal(fanProposal("2", messages.slice(0, 3), hash, product), null);
});

test("revalida disponibilidad, precios y límite mayorista en cada respuesta", async () => {
  for (const stockUnits of [0, 1, 2, 3]) {
    const row = { ...product, unitPrice: 84, stockUnits, wholesalePrice: 73 };
    const answer = await fanDecision(image, hash, async () => ({ ...rule, row }));
    assert.equal(answer!.text.includes("S/ 84"), stockUnits > 0);
    assert.equal(answer!.text.includes("S/ 73"), stockUnits >= 3);
    assert.doesNotMatch(answer!.text, /S\/ (72|62)/);
  }
  for (const change of [{ isVisible: false }, { code: "N1434" }, { name: "Otro ventilador" }, { id: "changed" }, { unitPrice: 0 }]) {
    const row = { ...product, ...change };
    assert.doesNotMatch((await fanDecision(image, hash, async () => ({ ...rule, row })))!.text, /S\//);
    assert.equal(fanProposal("2", messages, hash, { ...product, stockUnits: 0 }), null);
  }
});

test("no desvía otras fotos, códigos, negaciones, pedidos o consultas de asesor", async () => {
  for (const message of ["N2527", "No quiero ventilador torre", "Busco un ventilador torre Xiaomi", "N2527 y N1434", "Quiero un asesor", "3 unidades", "Solo quiero el Taurus"]) {
    assert.equal(await fanDecision({ ...image, message }, hash, approved), null);
    assert.equal(await fanDecision(text(message), null, approved), null);
  }
  assert.equal(await fanDecision(image, hash, async () => null), null);
  assert.equal(await fanDecision(image, "b".repeat(64), approved), null);
  assert.equal(await fanDecision({ ...image, attachmentCount: 2 }, hash, approved), null);
  assert.equal(await fanDecision({ ...text("precio"), recentMessages: messages.slice(0, 4) }, null, approved), null);
  assert.equal(await fanDecision(text("sí"), null, approved), null);
});

test("Messenger envía una sola tarjeta solo al pedir la foto, respeta pausa y canal", async () => {
  let vision = 0, cards = 0, paused = false;
  const secret = "test".repeat(10);
  const answer = createSuperBotService({
    matchProductImage: async () => { vision++; return { status: "unmatched", reason: "ambiguous" }; },
    answerShopAssistant: async () => {
      cards++;
      const card = { code: "N2527", stockUnits: 3, unitPriceValue: 72, imageUrl: "/fan.jpg" } as ShopAssistantProductCard;
      return { text: "Detalles", products: [{ ...card, code: "OTHER" }, card] };
    },
    composeLiveReply: async () => assert.fail("La IA no debe reescribir la alternativa"),
  });
  const post = createSuperBotReplyHandler({
    answer, getConfiguredKey: () => secret, eventStore: createSuperBotEventStore(),
    getAutomationState: async () => paused ? "paused" : "enabled",
    log: () => undefined,
    telemetry: { reserve: async () => ({ kind: "untracked", id: null }), responded: async () => true,
      paused: async () => undefined, failed: async () => undefined },
    messengerDecision: input => fanDecision(input, input.hasAttachments ? hash : null, approved),
    reviewPhoto: async (_, reply) => reply,
  });
  let seq = 0;
  const send = (payload: object, channel = "messenger") => post(new Request("https://example.invalid", {
    method: "POST", headers: { "x-super-bot-key": secret },
    body: JSON.stringify({ channel, eventId: String(++seq), conversationId: "77", ...payload }),
  }));
  const first = (await (await send(image)).json()).reply;
  assert.equal(first.text, preview.preview);
  assert.equal(first.products, undefined);
  assert.equal(first.contextProductCode, undefined);
  const follow = { recentMessages: [{ role: "assistant", text: first.text }] };
  const price = (await (await send({ ...follow, message: messages[4].text })).json()).reply;
  assert.match(price.text, /Taurus[^]*S\/ 72/);
  assert.equal(cards, 0);
  const picture = (await (await send({ ...follow, message: "Sí, por favor" })).json()).reply;
  assert.deepEqual(picture.products.map((p: ShopAssistantProductCard) => p.code), ["N2527"]);
  assert.equal(cards, 1);
  assert.equal(vision, 0);
  assert.equal((await (await send({ ...image, message: "Quiero un asesor" })).json()).reply.meta.intent, "human-assistance");
  await send({ ...image, imageDataUrl: "data:image/jpeg;base64,/9j/" }, "tiktok");
  assert.equal(vision, 1);
  paused = true;
  assert.equal((await send(image)).status, 409);
});
