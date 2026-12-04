import assert from "node:assert/strict";
import test from "node:test";
import { createSuperBotService } from "./super-bot";
import { createSuperBotReplyHandler } from "./super-bot-internal-reply";
import { createSuperBotEventStore, createSuperBotRateLimiter } from "./super-bot-security";

for (const message of ["asesor", "quiero hablar con un asesor", "pásame con una persona", "necesito un vendedor para la raqueta", "quiero un asesor para reclamar la garantía", "atención humana"]) {
  test(`solicitud humana tiene prioridad y deriva después del acuse: ${message}`, async () => {
    const answer = createSuperBotService({
      answerShopAssistant: async () => { throw new Error("No buscar productos después de solicitar una persona"); },
      matchProductImage: async () => { throw new Error("No analizar la foto antes de derivar"); },
      composeLiveReply: async () => { throw new Error("No reescribir la derivación"); },
    });
    const reply = await answer({ message, imageDataUrl: "data:image/png;base64,TEST", productContextCode: "TEST-RAQUETA" });
    assert.equal(reply.meta?.handoffAfterReply, true);
    assert.equal(reply.meta?.requiresAdvisor, undefined);
    assert.match(reply.text, /derivo.*asesor/i);
    assert.equal(reply.products, undefined);
  });
}

for (const message of ["no quiero hablar con un asesor", "precio por persona", "raquete electrica mata sancudos"]) {
  test(`no deriva consultas de catálogo o rechazo de asesor: ${message}`, async () => {
    const answer = createSuperBotService({ answerShopAssistant: async () => ({ text: "Respuesta verificada", meta: { intent: "product-unavailable", usedOllama: false } }) });
    const reply = await answer({ message });
    assert.notEqual(reply.meta?.handoffAfterReply, true);
  });
}

test("una foto sin identificar pide detalle y permite seguir conversando", async () => {
  const reply = await createSuperBotService()({ message: "imagen", hasAttachments: true });
  assert.notEqual(reply.meta?.handoffAfterReply, true);
  assert.match(reply.text, /nombre|modelo/i);
});

test("confirmar un producto deriva para cerrar la compra", async () => {
  const answer = createSuperBotService({ getMessengerUrl: async () => "https://example.com" });
  const reply = await answer({ message: "lo quiero", productContextCode: "TEST-LAMP" });
  assert.equal(reply.meta?.handoffAfterReply, true);
  assert.match(reply.text, /asesor/i);
});

test("rechazar un asesor tampoco activa el fallback de servicios", async () => {
  const answer = createSuperBotService({ answerShopAssistant: async () => ({ text: "" }), getMessengerUrl: async () => "https://example.com" });
  const reply = await answer({ message: "no quiero hablar con un asesor" });
  assert.notEqual(reply.meta?.handoffAfterReply, true);
});

test("consultar medios de pago informa sin prometer una derivación no solicitada", async () => {
  const answer = createSuperBotService({ answerShopAssistant: async () => ({ text: "" }), getMessengerUrl: async () => "https://example.com", composeLiveReply: async ({ verifiedReply }) => verifiedReply });
  const reply = await answer({ message: "cómo puedo pagar" });
  assert.match(reply.text, /Yape/);
  assert.doesNotMatch(reply.text, /asesor continuará/);
  assert.notEqual(reply.meta?.handoffAfterReply, true);
});

test("el contrato interno conserva el acuse y la señal de derivación en reintentos", async () => {
  const key = "test-only-key-".repeat(3);
  const answer = createSuperBotService();
  let calls = 0;
  const post = createSuperBotReplyHandler({
    getConfiguredKey: () => key,
    getAutomationState: async () => "enabled",
    answer: async input => { calls++; return answer(input); },
    handoffPendingConversation: async () => { throw new Error("No pausar antes de entregar el acuse"); },
    telemetry: { reserve: async () => ({ kind: "untracked", id: null }), responded: async () => undefined, paused: async () => undefined, failed: async () => undefined },
    eventStore: createSuperBotEventStore(),
    rateLimiter: createSuperBotRateLimiter({ perClientLimit: 20, globalLimit: 20 }),
    clientKey: () => "handoff-test", log: () => undefined,
  });
  let previous: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await post(new Request("https://example.test/api/internal/super-bot/reply", {
      method: "POST", headers: { "Content-Type": "application/json", "x-super-bot-key": key },
      body: JSON.stringify({ message: "quiero hablar con un asesor", channel: "messenger", conversationId: "test-handoff", eventId: "test-handoff-event" }),
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.reply.meta.handoffAfterReply, true);
    assert.match(body.reply.text, /derivo.*asesor/i);
    assert.notEqual(body.automated, false);
    if (attempt) assert.deepEqual(body, previous);
    previous = body;
  }
  assert.equal(calls, 1);
});
