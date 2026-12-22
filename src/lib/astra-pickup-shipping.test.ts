import { test } from "node:test";
import assert from "node:assert/strict";
import { pickupDestination, flagPickup } from "./astra-pickup-shipping";
import type { Prisma } from "@prisma/client";
test("Detecta cambio de recojo a provincia con mensajes reales y abreviados", () => {
  for (const q of [
    "hola quiero aser este pedido ase envio para huanuco",
    "ya le envie lo podria enviar mañana para la provincia de huanuco",
    "pueden enviar a Huánuco?",
    "no puedo recogerlo, envíenlo a Huánuco",
  ])
    assert.equal(pickupDestination(q), "Huánuco", q);
  assert.equal(
    pickupDestination("envios a provincia?"),
    "Confirmar ciudad y agencia",
  );
  assert.equal(pickupDestination("mandar para cuzco"), "Cusco");
  assert.equal(pickupDestination("envio por shalom para arequipa"), "Arequipa");
  for (const q of [
    "ya le envié el comprobante",
    "no quiero envío a Huánuco",
    "Te envío la foto para Huánuco",
    "soy de Huánuco",
    "sin envío, recojo en tienda",
    "mejor lo recojo",
    "ya enviaron mi pedido?",
    "Te envío el pago a tu Yape",
  ])
    assert.equal(pickupDestination(q), undefined, q);
});
test("Separa pedidos ambiguos, no cambia total ni cobro, ni avisa dos veces", async () => {
  for (const n of [0, 1, 2]) {
    const rows = Array.from({ length: n }, (_, i) => ({
      orderId: "o" + i,
      order: { orderNumber: "P" + i, deliveryType: "PICKUP" },
    }));
    const tasks: anyRow[] = [],
      alerts: anyRow[] = [];
    type anyRow = {
      id: string;
      orderId?: string;
      advisorId?: string;
      ownerId?: string;
    };
    const tx = {
      astraSale: { findMany: () => rows },
      $executeRaw: () => 1,
      conversation: {
        findFirst: () => ({ assignedUserId: "ana" }),
        update: () => 1,
      },
      user: { findMany: () => [] },
      astraHandoff: {
        findFirst: () => tasks[0],
        findUnique: () => tasks[0],
        upsert: ({ create }: { create: anyRow }) => tasks.push(create),
      },
      advisorTool: {
        upsert: ({ create }: { create: anyRow }) => alerts.push(create),
      },
    } as unknown as Prisma.TransactionClient;
    for (let i = 0; i < 2; i++)
      await flagPickup(
        tx,
        { channel: "WEB", conversationId: "chat" },
        "quiero envio a huanuco",
        new Date(),
      );
    assert.equal(tasks.length, n ? 1 : 0);
    assert.equal(alerts.length, n ? 1 : 0);
    assert.equal(tasks[0]?.orderId, n === 1 ? "o0" : undefined);
    if (n) assert.equal(alerts[0].ownerId, "ana");
  }
});
