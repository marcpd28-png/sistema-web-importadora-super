import type { Prisma } from "@prisma/client";
import { deskPrefix } from "./erp-quote-document";

type Tx = Prisma.TransactionClient;
type Channel = "WEB" | "WHATSAPP" | "MESSENGER";
export const pendingWorkMessage = "Hay una cotización o solicitud pendiente. Completa la gestión o transfiere el chat antes de finalizar.";

// Called under the chat row lock. A document that has already been issued is
// history. Only unfinished work can prevent an explicit end of service.
export async function hasPendingWork(tx: Tx, channel: Channel, conversationId: string) {
  const chat = { channel, conversationId };
  const handoff = await tx.astraHandoff.findFirst({
    where: { ...chat, closedAt: null, OR: [
      { orderId: null }, { sale: { order: { status: "PENDING" } } },
      { kind: "pickup_shipping", sale: { order: { status: "PAID" } } },
    ] },
    select: { id: true },
  });
  if (handoff) return true;
  const prefix = deskPrefix(chat);
  if (await tx.quote.findFirst({
    where: { id: { startsWith: prefix }, status: { in: ["PENDING", "IN_REVIEW"] } },
    select: { id: true },
  })) return true;
  if (channel !== "WEB") return false;
  // Follow the same document IDs as the web order and revision editors.
  const [row] = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "AstraSale" s JOIN "Order" o ON o.id = s."orderId"
      LEFT JOIN "Quote" q ON q.id = 'web-order-' || s."orderId"
      LEFT JOIN "Quote" d ON d.id = ${prefix + "revision-"} || (s."advisorQuoteDraft"->>'version')
      WHERE s.channel='WEB' AND s."conversationId"=${conversationId}
        AND o.status='PENDING' AND NOT o."isTest" AND s."confirmedAt" IS NULL
        AND ((s."requestErpQuote" AND s."paymentReportedAt" IS NULL
          AND (q.id IS NULL OR q.status IN ('PENDING','IN_REVIEW','ERROR')))
          OR (s."advisorQuoteDraft"->>'version' IS NOT NULL
          AND (d.id IS NULL OR d.status IN ('PENDING','IN_REVIEW','ERROR'))))
    ) AS active`;
  return row.active;
}

// Ownership changes and the open tasks move together. Never reattribute past sales.
export async function assignOpenWork(tx: Tx, channel: Channel, ids: string[], advisorId: string | null) {
  if (!ids.length) return;
  const where = { channel, conversationId: { in: ids }, closedAt: null };
  await tx.astraHandoff.updateMany({ where, data: { advisorId } });
  if (!advisorId) return;
  const pickups = await tx.astraHandoff.findMany({
    where: { ...where, kind: "pickup_shipping" },
    select: { id: true, conversationId: true, destination: true, createdAt: true },
  });
  for (const row of pickups) {
    await tx.advisorTool.upsert({
      where: { id: row.id }, update: { ownerId: advisorId },
      create: {
        id: row.id, ownerId: advisorId, channel, conversationId: row.conversationId,
        kind: "reminder", dueAt: row.createdAt,
        label: "Cotizar envío · " + (row.destination || "Confirmar destino"),
        body: "Marcó recojo y pidió envío. Revisa el pago y cotiza el flete aparte sin repetir el cobro.",
      },
    });
  }
}
