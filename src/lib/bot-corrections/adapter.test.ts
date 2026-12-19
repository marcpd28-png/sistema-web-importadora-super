import test from "node:test";
import assert from "node:assert/strict";
import { createSuperBotReplyHandler } from "../super-bot-internal-reply";
import { createSuperBotEventStore } from "../super-bot-security";
import { createSuperBotService } from "../super-bot";

test("el fallo real de imagen pasa por revisión una vez y vuelve a verificar la pausa", async () => {
  const secret = "local-test".repeat(5);
  let reviews = 0;
  let paused = false;
  const respond = createSuperBotReplyHandler({
    getConfiguredKey: () => secret,
    eventStore: createSuperBotEventStore(),
    getAutomationState: async () => paused ? "paused" : "enabled",
    log: () => undefined,
    telemetry: {
      reserve: async () => ({ kind: "untracked", id: null }),
      responded: async () => true, paused: async () => undefined, failed: async () => undefined,
    },
    answer: createSuperBotService({
      matchProductImage: async () => ({ status: "unmatched", reason: "ambiguous" }),
      answerShopAssistant: async () => assert.fail("una foto ambigua no autoriza cotizar"),
    }),
    reviewPhoto: async (input, reply) => {
      assert.equal(input.conversationId, "501");
      assert.deepEqual(input.imageMessageIds, ["provider-1"]);
      assert.match(reply.text, /No pude identificar el producto con seguridad/);
      if (++reviews === 2) paused = true;
      return { text: "¿Te refieres al modelo N2100?" };
    },
  });
  const request = (eventId: string) => respond(new Request("https://test.invalid/", {
    method: "POST", headers: { "x-super-bot-key": secret },
    body: JSON.stringify({ channel: "messenger", conversationId: "501", eventId,
      message: "¿precio?", hasAttachments: true, attachmentCount: 1,
      imageMessageIds: ["provider-1"], imageDataUrl: "data:image/jpeg;base64,/9j/" }),
  }));
  for (const response of await Promise.all([request("1"), request("1")])) {
    assert.equal(response.status, 200);
    assert.match((await response.json()).reply.text, /N2100/);
  }
  assert.equal(reviews, 1);
  const stopped = await request("2");
  assert.equal(stopped.status, 409);
  assert.equal((await stopped.json()).reply, undefined);
});
