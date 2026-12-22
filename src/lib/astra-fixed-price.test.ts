import { test } from "node:test";
import assert from "node:assert/strict";
import { planCart } from "./astra-chat-cart";
import { fixedPriceRequest } from "./astra-sales-followup";
import type { prisma } from "./prisma";

const ask = (
  q: string,
  stockUnits = 8,
  wholesalePrice: number | null = 39,
  choices = ["N422"],
) =>
  planCart(
    {
      product: {
        findFirst: async () => ({
          code: "N422",
          name: "Enfriador de aire",
          stockUnits,
          unitPrice: 49,
          wholesalePrice,
          wholesaleMinQty: 3,
          category: "Hogar",
          brand: "",
          specifications: [],
        }),
      },
    } as unknown as typeof prisma,
    "WHATSAPP",
    q,
    "P-TEST",
    { choices },
  );

test("La contraoferta no cambia el precio ni la cantidad", async () => {
  for (const q of [
    "Está caro",
    "¿Cuánto es lo menos?",
    "me haces un descuento",
    "me lo dejas en S/ 28.50",
    "te doy 30",
    "10% de descuento",
    "¿No hay rebaja?",
    "último precio",
  ]) {
    const a = await ask(q);
    assert.equal(a?.kind, "ask", q);
    assert.equal(a.cart.proposedQty, 1, q);
    assert.match(a.text, /1 × S\/ 49.00 = S\/ 49.00/, q);
    assert.doesNotMatch(a.text, /28\.50|30\.00/);
    assert.equal(a.cart.webOrder, undefined);
  }
});
test("El precio mayorista depende de cantidad, stock y tarifa publicada", async () => {
  assert.match(
    (await ask("si llevo tres hay descuento"))!.text,
    /3 × S\/ 39.00 = S\/ 117.00/,
  );
  assert.match(
    (await ask("hay descuento por 2"))!.text,
    /2 × S\/ 49.00 = S\/ 98.00/,
  );
  assert.doesNotMatch((await ask("está caro", 2))!.text, /39.00/);
  assert.doesNotMatch((await ask("hay descuento", 8, null))!.text, /39.00/);
  assert.equal(
    (await ask("hay descuento por 3", 2))?.cart.proposedQty,
    undefined,
  );
  assert.equal(
    (await ask("hay descuento", 8, 39, ["N422", "N2503"]))?.cart.proposedQty,
    undefined,
  );
});
test("No interpretar otras consultas como negociación", () => {
  for (const s of [
    "no gracias",
    "confirmo",
    "descuento por cajón",
    "ya pagué",
    "envío caro",
    "quiero asesor",
    "no quiero descuento",
    "2",
    "tienes algo más barato",
  ])
    assert.equal(fixedPriceRequest(s), undefined, s);
});
