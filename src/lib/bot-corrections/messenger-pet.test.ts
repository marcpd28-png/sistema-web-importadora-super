import test from "node:test";
import assert from "node:assert/strict";
import { createSuperBotReplyHandler } from "../super-bot-internal-reply";
import { createSuperBotEventStore } from "../super-bot-security";
import { createSuperBotService } from "../super-bot";
import { proposeCorrection } from "./proposal";
import { ambiguousPet, MESSENGER_LIKE, PET_KEY, PET_QUESTION, petDecision, type MessengerTurn } from "./messenger-pet";

const user = (text: string) => ({ role: "user" as const, text });
const bot = (text: string) => ({ role: "assistant" as const, text });
const recentMessages = [
  user("Mascota inteligente"), bot("Indícame el producto"), user("Precio"),
  user("Su dirección"), bot("Nuestra tienda está en Lima."),
];
const sticker: MessengerTurn = { message: "", hasAttachments: true, attachmentCount: 1, recentMessages };
const yes = async () => true;
const no = async () => false;

test("el Me gusta y la consulta de precio conservan la referencia del cliente", async () => {
  assert.equal(await petDecision(sticker, yes, yes), "clarify");
  for (const message of ["Mascota inteligente", "Precio", "👍", "👍🏽", "Hola, busco una mascota inteligente"]) {
    assert.equal(await petDecision({ message, recentMessages, hasAttachments: false }, yes, no), "clarify");
  }
  assert.equal(await petDecision({ ...sticker, recentMessages: [...recentMessages, bot(PET_QUESTION)] }, yes, yes), "remind");
  assert.equal(await petDecision({ ...sticker, recentMessages: [bot("Mascota inteligente")] }, yes, yes), "acknowledge");
  assert.equal(await petDecision({ ...sticker, recentMessages: [...recentMessages, user("Busco un ventilador")] }, yes, yes), "acknowledge");
});

test("una foto real, varios archivos, una regla inactiva o un cambio de tema no seleccionan el dispensador", async () => {
  assert.equal(await petDecision(sticker, yes, no), null);
  assert.equal(await petDecision({ ...sticker, attachmentCount: 2 }, yes, yes), null);
  assert.equal(await petDecision(sticker, no, yes), null);
  assert.equal(await petDecision({ ...sticker, message: "Quiero hablar con un asesor" }, yes, yes), "strip");
  for (const message of ["Dispensador para mascota inteligente", "Robot mascota inteligente", "N2408", "No quiero mascota inteligente", "Su dirección"]) {
    assert.equal(ambiguousPet(message), false);
    assert.equal(await petDecision({ message, hasAttachments: false, recentMessages }, yes, no), null);
  }
  assert.equal(await petDecision({ message: "precio", hasAttachments: false, recentMessages: [...recentMessages, user("N2408")] }, yes, no), null);
});

test("el panel solo ofrece la regla para el archivo verificado y nunca guarda un código de producto", () => {
  const messages = [...recentMessages, user(""), bot("Recibí tu archivo o imagen. Puedo ayudarte a ubicarlo.")].map(
    (m,i) => ({ ...m, at: new Date(i*1000).toISOString(), id: String(i), image: i === recentMessages.length }),
  );
  const incident = { channel: "messenger", id: String(recentMessages.length), imageHash: MESSENGER_LIKE };
  const p = proposeCorrection(incident, messages, []);
  assert.equal(p?.key, PET_KEY);
  assert.equal(p?.preview, PET_QUESTION);
  assert.equal(p?.productCode, null);
  assert.notEqual(proposeCorrection({ ...incident, imageHash: null }, messages, [])?.key, PET_KEY);
  assert.notEqual(proposeCorrection({ ...incident, channel: "tiktok" }, messages, [])?.key, PET_KEY);
});

test("el adaptador respeta la pausa, el asesor y el canal, y omite visión para una reacción aprobada", async () => {
  const secret = "local-only".repeat(5);
  let vision = 0;
  let paused = false;
  const post = createSuperBotReplyHandler({
    getConfiguredKey: () => secret, eventStore: createSuperBotEventStore(),
    getAutomationState: async () => paused ? "paused" : "enabled",
    log: () => undefined,
    telemetry: {
      reserve: async () => ({ kind: "untracked", id: null }), responded: async () => true,
      paused: async () => undefined, failed: async () => undefined,
    },
    messengerDecision: input => petDecision(input, yes, yes),
    answer: createSuperBotService({
      matchProductImage: async () => { vision++; return { status: "unmatched", reason: "ambiguous" }; },
      answerShopAssistant: async () => assert.fail("No se debe cotizar"),
    }),
    reviewPhoto: async (_, reply) => reply,
  });
  let seq = 0;
  const send = (channel: string, message = "") => post(new Request("https://example.invalid", {
    method: "POST", headers: { "x-super-bot-key": secret },
    body: JSON.stringify({ ...sticker, message, eventId: String(++seq), conversationId: "22",
      channel, imageDataUrl: "data:image/jpeg;base64,/9j/", imageMessageIds: ["test"] }),
  }));
  assert.equal((await (await send("messenger")).json()).reply.text, PET_QUESTION);
  assert.equal((await (await send("messenger", "Quiero un asesor")).json()).reply.meta.intent, "human-assistance");
  assert.equal(vision, 0);
  await send("tiktok");
  assert.equal(vision, 1);
  paused = true;
  assert.equal((await send("messenger")).status, 409);
});
