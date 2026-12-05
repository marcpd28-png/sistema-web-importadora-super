import assert from "node:assert/strict";
import test from "node:test";
import { createSuperBotService } from "./super-bot";

test("price requested after a shown product remains in the delivered text", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({
      text: "Loona (N1452): S/ 2,499.00 por unidad.",
      contextProductCode: "N1452",
      products: [{ code: "N1452", name: "Loona" } as never],
    }),
    composeLiveReply: async input => input.verifiedReply,
  });
  const reply = await answer({ message: "Precio de la petbot", shownProductCodes: ["N1452"] });
  assert.match(reply.text, /2,499/);
});

test("an unresolved product is not a claim that an adviser is reviewing it", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "" }),
    getMessengerUrl: async () => "https://m.me/example",
  });
  const reply = await answer({ message: "producto desconocido xyz" });
  assert.doesNotMatch(reply.text, /mientras un asesor revisa/);
  assert.equal(reply.meta?.intent, "product_clarification");
});
