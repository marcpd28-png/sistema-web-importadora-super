import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { cartFromReceipt, quoteReply, replyTopic } from "./astra-quote-reply";
import { photoIntent } from "./astra-photo-request";

test("Una respuesta al seguimiento conserva la opción, no la atribución ni el precio anterior", () => {
  const receipt = {
    choices: ["O842-BLUE"],
    quantity: 2,
    quoted: true,
    followup: true,
    sourceQuote: "first",
    replyToFollowup: "last",
  };
  assert.deepEqual(cartFromReceipt(receipt), {
    choices: ["O842-BLUE"],
    quantity: 2,
  });
  assert.equal(receipt.followup, true);
});
test("Reconoce las tres respuestas reales y mantiene los límites de la intención", () => {
  assert.equal(replyTopic("Buscaba para niña 🥹", ""), "child");
  assert.equal(replyTopic("En rosado", ""), "pink");
  assert.equal(replyTopic("Envía foto lo que tienes", ""), "photos");
  assert.equal(photoIntent("Envía foto lo que tienes"), "request");
  assert.equal(
    replyTopic(
      "Para sala y cuarto",
      "El AB-12 es compacto. ¿Para qué ambiente lo usarías?",
    ),
    "room",
  );
  assert.equal(
    replyTopic("Para sala y cuarto", "¿Cuántas unidades deseas?"),
    undefined,
  );
  for (const raw of [
    "No envíes fotos",
    "Ya pagué",
    "para niña ya no",
    "quiero una asesora",
    "para sala y cuarto no",
    "Envía foto de la cuenta",
  ])
    assert.equal(
      replyTopic(raw, "¿Qué ambiente es para el ventilador?"),
      undefined,
    );
});
test("No recomienda equipos ajenos a la consulta ni modifica un pedido en curso", async () => {
  const tx = {
    product: {
      findMany: async () => [{ code: "X1", name: "SOPORTE DE TABLET KIDS" }],
    },
  } as unknown as Prisma.TransactionClient;
  const chat = { channel: "MESSENGER" as const, conversationId: "demo" };
  assert.equal(
    await quoteReply(tx, chat, "para niña", "", "P-1234567890", {
      choices: ["X1"],
    }),
    undefined,
  );
  assert.equal(
    await quoteReply(
      tx,
      chat,
      "Para sala y cuarto",
      "¿En qué ambiente usarás el ventilador?",
      "P-1234567890",
      { choices: ["X1"] },
    ),
    undefined,
  );
  assert.equal(
    await quoteReply(tx, chat, "Envía foto lo que tienes", "", "P-1234567890", {
      choices: ["X1"],
      box: true,
    }),
    undefined,
  );
});
