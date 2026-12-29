import type { Prisma } from "@prisma/client";
import { chatOrderReferences } from "./chat-order-code";
import { queueAdvisor } from "./astra-handoff";
import { deliveryDestination } from "./astra-brief-offer";
import { words, type AstraChannel } from "./astra-policy";
import { createHash } from "node:crypto";

// Only display recognized place names in the queue, never copy the customer's address.
export function pickupDestination(text: string) {
  if (!text || text.length > 1000) return;
  const q = words(text).replace(/\bembio(s?)\b/g, "envio$1");
  if (
    /\b(no (?:quiero|necesito|deseo|hagan|hace[n]?|me hagan|me envie[n]?|lo envie[n]?|envien|envio|manden)|sin envio|cancel\w*|prefiero reco\w+|mejor (?:lo )?reco\w+|voy a recoger|yo (?:lo )?recojo|devolucion|ya (?:me )?enviaron)\b/.test(
      q,
    )
  )
    return;
  if (
    /\b(?:envio|enviar|mande|mando) (?:el |mi |un |la |los )?(?:pago|comprobante|voucher|yape|plin|captura|foto|datos|dinero|transferencia|factura)\b/.test(
      q,
    ) &&
    !/\b(?:paquete|pedido|producto|encomienda)\b/.test(q)
  )
    return;
  const action =
    /\b(?:envios?|envian|envias|enviar(?:lo|la|me|melo)?|envien(?:melo|me|lo)?|enviame|enviemelo|enviarlo|envienlo|mandar(?:lo|me|melo)?|mandan|mandame|manden(?:lo|me)?|despach(?:ar|an|o)|delivery|flete|encomienda|entregan|entrega a domicilio)\b/.exec(
      q,
    );
  if (!action) return;
  const tail = q.slice(action.index);
  const tokens = tail.split(" ").slice(0, 28);
  for (let i = 1; i < tokens.length; i++) {
    for (let k = 4; k > 0; k--) {
      const city = deliveryDestination(tokens.slice(i, i + k).join(" "));
      if (city) return city;
    }
  }
  if (
    /\b(provincias?|departamento|agencia|shalom|olva|marvisur|domicilio)\b/.test(
      q,
    )
  )
    return "Confirmar ciudad y agencia";
  if (
    /\b(?:a|para|hasta|hacia) (?:la |el )?(?!mi |tu |su |la tienda|tienda|recoger|recojo|pagar|que |nombre |ver |hacer |usted|ustedes|manana|hoy|ayer|las |los )([a-z]{3,})\b/.test(
      tail,
    ) ||
    /^(?:quiero|necesito|prefiero|cambiar a|deseo) (?:el )?(?:envio|delivery)$/.test(
      q,
    )
  )
    return "Confirmar destino";
}

type Tx = Prisma.TransactionClient;
type Chat = { channel: AstraChannel; conversationId: string };
export async function flagPickup(tx: Tx, chat: Chat, text: string, at: Date) {
  const destination = pickupDestination(text);
  if (!destination) return;
  const references = chatOrderReferences(text);
  const sales = await tx.astraSale.findMany({
    where: {
      ...chat,
      createdAt: { lte: at, ...(references.length?{}:{gte:new Date(+at-7*86400000)}) },
      order: {
        isTest: false,
        status: { in: ["PENDING", "PAID"] },
        ...(references.length ? { orderNumber: { in: references } } : {}),
      },
    },
    select: {
      orderId: true,
      order: { select: { orderNumber: true, deliveryType: true } },
      handoff: { select: { id: true } },
      paymentReportedAt: true,
      confirmedAt: true,
    },
  });
  if (!sales.some((x) => x.order.deliveryType === "PICKUP")) return;
  const sale =
    sales.length === 1 && references.length < 2 ? sales[0] : undefined;
  if (sale?.handoff) return;
  const id =
    "pickup-" +
    (sale?.orderId ??
      createHash("sha256")
        .update(
          JSON.stringify([
            chat.channel,
            chat.conversationId,
            sales.map((x) => x.orderId).sort(),
          ]),
        )
        .digest("hex"));
  const prior = await tx.astraHandoff.findFirst({
    where: {
      OR: [{ id }, { ...chat, kind: "pickup_shipping", closedAt: null }],
    },
  });
  if (prior) return;
  await queueAdvisor(tx, {
    ...chat,
    id,
    kind: "pickup_shipping",
    orderId: sale?.orderId,
    destination,
  });
  const row = await tx.astraHandoff.findUnique({ where: { id } });
  if (!row?.advisorId || row.closedAt) return true;
  await tx.advisorTool.upsert({
    where: { id },
    update: {},
    create: {
      id,
      ownerId: row.advisorId,
      ...chat,
      kind: "reminder",
      dueAt: new Date(),
      label:
        "Cotizar envío · " +
        destination +
        " · " +
        (sale?.order.orderNumber || "Confirmar pedido"),
      body:
        "Marcó recojo y pidió envío. Confirma el destino y cotiza el flete aparte. " +
        (sale?.paymentReportedAt || sale?.confirmedAt
          ? "Ya hay aviso de pago. No repitas el cobro."
          : "Revisa el chat antes de cobrar."),
    },
  });
  return true;
}
