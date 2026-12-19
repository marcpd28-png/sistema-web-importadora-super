import assert from "node:assert/strict";
import test from "node:test";
import { whatsappDraft } from "./whatsapp-draft";
import { composeLiveSuperBotReply } from "./super-bot-live-ai";

const target = { conversationId: "wa-chat", messageId: "inbound", advisorId: "advisor" };
const latest = {
  id: "inbound", direction: "INBOUND", senderType: "CUSTOMER", messageType: "TEXT",
  content: "¿Cuánto cuesta? Mi celular es +51 999 555 444", createdAt: new Date(), status: "delivered",
} as const;
const services = {
  readThread: async () => [latest],
  enabled: async () => true,
  findFacts: async () => ({ text: "¿Qué modelo buscas?" }),
  compose: async () => ({ text: "¿Cuál de los modelos te interesa?" }),
};

test("WhatsApp only drafts text with Astra from the current chat and masks personal identifiers", async () => {
  let calls = 0;
  const result = await whatsappDraft(target, {
    ...services,
    readThread: async scope => {
      assert.deepEqual(scope, target);
      return [latest,
        { ...latest, id: "audio", messageType: "AUDIO", content: "private-audio" },
        { ...latest, id: "prior", direction: "OUTBOUND", senderType: "AGENT", content: "Un parlante, demo@example.com" }];
    },
    compose: input => composeLiveSuperBotReply(input, {
      apiKey: "test-key", enabled: true,
      fetchImpl: async (url, init) => {
        calls++;
        assert.equal(url, "https://api.openai.com/v1/responses");
        const request = JSON.parse(String(init?.body));
        assert.equal(request.model, "gpt-6.3-astra");
        assert.equal(request.reasoning.effort, "medium");
        assert.equal(request.store, false);
        assert.match(request.instructions, /borrador de WhatsApp/);
        assert.match(request.input, /Un parlante/);
        assert.doesNotMatch(request.input, /999|demo@example|private-audio|wa-chat/);
        return Response.json({ status: "completed", output_text: JSON.stringify({
          language: "es-PE", text: "¿Qué modelo de parlante buscas?", productCodes: [],
        }) });
      },
    }),
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { status: 200, text: "¿Qué modelo de parlante buscas?" });
});

test("no inference for another adviser, a paused bot, a stale turn, expired window or unsupported message", async () => {
  const deps = { ...services, findFacts: async () => assert.fail("no catalog or AI request expected") };
  assert.equal((await whatsappDraft(target, { ...deps, readThread: async () => null })).status, 404);
  assert.equal((await whatsappDraft(target, { ...deps, enabled: async () => false })).status, 503);
  for (const turn of [
    { ...latest, id: "newer" }, { ...latest, status: "deleted" },
    { ...latest, createdAt: new Date(Date.now() - 86_400_000) },
    { ...latest, direction: "OUTBOUND" as const }, { ...latest, messageType: "IMAGE" as const },
  ]) {
    assert.equal((await whatsappDraft(target, { ...deps, readThread: async () => [turn] })).status, 409);
  }
});

test("an assignment change or new customer message invalidates the pending draft", async () => {
  for (const next of [null, [{ ...latest, id: "newer" }]]) {
    let reads = 0;
    const result = await whatsappDraft(target, { ...services, readThread: async () => ++reads === 1 ? [latest] : next });
    assert.equal(result.status, 409);
    assert.equal("text" in result, false);
  }
});

test("provider fallback and adviser-only decisions never appear as Astra drafts", async () => {
  const fallback = await whatsappDraft(target, { ...services, compose: async input => input.verifiedReply });
  assert.equal(fallback.status, 503);
  const review = await whatsappDraft(target, { ...services,
    findFacts: async () => ({ text: "Revisar pago", meta: { requiresAdvisor: true } }),
    compose: async () => assert.fail("adviser-only decision"),
  });
  assert.equal(review.status, 422);
});
