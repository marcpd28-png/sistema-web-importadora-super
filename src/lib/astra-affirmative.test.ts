import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import {
  affirmative,
  cameraChoice,
  continueNegotiation,
} from "./astra-affirmative";
import { orderConfirmation } from "./astra-chat-cart";

test("Distingue una respuesta afirmativa de un pedido, pregunta o rechazo", () => {
  for (const s of [
    "Si",
    "Sí!!",
    "Siiiiii por favor",
    "claro que sí",
    "sí, gracias",
    "👍",
    "Sí porfa",
  ]) {
    assert.equal(affirmative(s), true, s);
    assert.equal(orderConfirmation(s), null);
  }
  for (const s of [
    "sí, pero no",
    "Si tiene",
    "Sí confirmo mi pedido",
    "sí, ya pagué",
    "¿Sí?",
    "no",
    "sí 2",
    "sí asesor",
    "sí, cancelar",
    "sí / no",
  ])
    assert.equal(affirmative(s), false, s);
});
test("La pregunta doble de la cámara no elige una función ni una cantidad", async () => {
  for (const channel of ["MESSENGER", "WHATSAPP"] as const) {
    const reply = await continueNegotiation(
      prisma,
      channel,
      "Siiiiii por favor",
      "P-1234567890",
      {},
      "¿Necesitas grabar en un lugar sin conexión o ver la cámara a distancia?",
    );
    assert.equal(reply?.cart.cameraChoice, true);
    assert.equal(reply?.kind, "ask");
    assert.match(reply.text, /1\. Grabar.*\n2\. Ver.*\n3\. Ambas/);
    assert.equal(cameraChoice("2"), "remote");
    assert.equal(cameraChoice("sin internet"), "offline");
    assert.equal(cameraChoice("las dos"), "both");
    assert.equal(cameraChoice("2 unidades"), undefined);
  }
});
test("Conserva las opciones, cantidades y solicitudes de ficha técnica", async () => {
  for (const channel of ["MESSENGER", "WHATSAPP"] as const) {
    const cart = {
      choices: ["O843", "O1150-BLUE"],
      quantity: 2,
      detailChoice: true,
    };
    const answer = await continueNegotiation(
      prisma,
      channel,
      "sí",
      "P-1234567890",
      cart,
      "¿De cuál quieres las características?",
    );
    assert.equal(answer?.kind, "ask");
    assert.deepEqual(answer.cart.choices, cart.choices);
    assert.equal(answer.cart.quantity, 2);
    assert.equal(answer.cart.detailChoice, true);
    assert.equal(answer.cart.webOrder, undefined);
    const one = await continueNegotiation(
      prisma,
      channel,
      "sí",
      "P-1234567890",
      { choices: ["O1125"] },
      "¿Cuántas unidades deseas?",
    );
    assert.match(one?.text ?? "", /O1125.*cantidad/);
    assert.equal(one?.cart.webOrder, undefined);
  }
});
