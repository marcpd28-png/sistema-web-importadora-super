import test from "node:test";
import assert from "node:assert/strict";
import { latestCustomer, messengerTurns } from "./astra-review";
import { createSuperBotReplyHandler } from "./super-bot-internal-reply";
import type { SocialMessage } from "./social-inbox";
import { reviewFacts } from "./super-bot";
import { whatsappDraft } from "./whatsapp-draft";

const row: SocialMessage = {
  id: "101", contactInboxId: "1", createdAt: new Date().toISOString(), messageType: "incoming",
  text: "¿Tienen stock?", deletedAt: null, sendError: null,
};

test("the review-only adapter never reserves, replays or answers a sales turn", async () => {
  const key = "x".repeat(32);
  let attempts = 0;
  const post = createSuperBotReplyHandler({
    humanReview: true, getConfiguredKey: () => key, log: () => {},
    getAutomationState: async () => "enabled",
    answer: async () => { attempts++; return { text: "never" }; },
    telemetry: {
      reserve: async () => { attempts++; return { kind: "untracked", id: null }; },
      paused: async () => {}, responded: async () => {}, failed: async () => {},
    },
  });
  for (const channel of ["web", "messenger", "whatsapp"]) {
    const res = await post(new Request("https://example.invalid/api/internal/super-bot/reply", {
      method: "POST", headers: { "content-type": "application/json", "x-super-bot-key": key },
      body: JSON.stringify({ message: "Hola", channel, eventId: "event", conversationId: "1" }),
    }));
    assert.equal(res.status, channel === "whatsapp" ? 400 : 409);
    assert.equal((await res.json()).text, undefined);
  }
  assert.equal(attempts, 0);
});

test("Messenger excludes system events, cancelled turns and attachments from prompts", () => {
  const file = { ...row, text: null, attachments: [{ id: "42", name: "test", url: "https://example.invalid" }] };
  const turns = messengerTurns([file, { ...row, id: "102", systemEvent: "provider_handover" }]);
  assert.ok(latestCustomer(turns, "101"));
  assert.doesNotMatch(JSON.stringify(turns), /example.invalid/);
  for (const change of [{ messageType: "outgoing" }, { deletedAt: "deleted" }, { id: "new" },
    { createdAt: "2000-01-01T00:00:00Z" }]) {
    assert.equal(latestCustomer(messengerTurns([{ ...row, ...change }]), "101"), null);
  }
});

test("all channels discard in-flight wording when an agent replies or a newer message arrives", async () => {
  for (const channel of ["WHATSAPP", "WEB", "MESSENGER"] as const) {
    for (const changed of [{ id: "102" }, { id: "103", messageType: "outgoing" }]) {
      let first = true;
      const result = await whatsappDraft({ channel, conversationId: "1", messageId: "101" }, {
        readThread: async () => messengerTurns([first ? row : { ...row, ...changed }]),
        findFacts: async () => ({ text: "¿Qué modelo buscas?" }), enabled: async () => true,
        compose: async input => {
          assert.equal(input.draftChannel, channel);
          assert.equal(input.textOnlyDraft, true);
          first = false;
          return { text: "No usar" };
        },
      });
      assert.equal(result.status, 409);
      assert.ok(!("text" in result));
    }
  }
});

test("greetings, thanks and attachments can be drafted even without a catalog match", async () => {
  for (const message of ["¡Hola!", "Gracias", "Ya pagué", "El cliente compartió una imagen sin contenido verificado."]) {
    const facts = await reviewFacts({ message });
    assert.ok(facts.text.trim());
    assert.doesNotMatch(facts.text, /Super Bot|pago confirmado|https?:/);
    assert.equal(facts.products, undefined);
  }
});
