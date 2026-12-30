import { proofFiles } from "./astra-collection";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ownsPaymentChat, paymentChannel } from "./advisor-payment";
import { incompleteAction, incompleteQueue, reviewQueue } from "./payment-queues";

const id = z.string().min(1).max(200);
const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive"), orderId: id, reason: z.enum(["No pagó", "Imagen equivocada", "Sin archivo", "Otro"]),
    detail: z.string().trim().max(250).default(""), proofCount: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("restore"), orderId: id, reviewId: id }).strict(),
]);

export class PaymentQueueError extends Error {}

export async function changePaymentQueue(db: PrismaClient, actor: { role: string; userId: string }, input: unknown) {
  const parsed = change.safeParse(input);
  if (!parsed.success || !actor.userId || !["ADMIN", "ASESOR"].includes(actor.role))
    throw new PaymentQueueError("Revisa el pedido y el motivo.");
  const data = parsed.data;
  if (data.action === "archive" && data.reason === "Otro" && !data.detail)
    throw new PaymentQueueError("Escribe el motivo.");
  const { orderId } = data;
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findFirst({
      where: { ...(data.action === "restore" ? incompleteQueue : reviewQueue), id: orderId },
      select: { astraSale: { select: { channel: true, conversationId: true, _count: { select: { proofs: { where: proofFiles } } } } },
        reviews: { where: { action: incompleteAction }, select: { id: true } } },
    });
    const sale = order?.astraSale;
    if (!sale || (data.action === "restore" && order.reviews[0]?.id !== data.reviewId) ||
        (data.action === "archive" && sale._count.proofs !== data.proofCount))
      throw new PaymentQueueError("El aviso cambió. Actualiza la lista y revisa los comprobantes.");
    const channel = paymentChannel.safeParse(sale.channel);
    if (actor.role === "ASESOR" && (!channel.success ||
        !await ownsPaymentChat(tx, channel.data, sale.conversationId, actor.userId, true)))
      throw new PaymentQueueError("Toma el chat antes de mover este aviso.");
    if (data.action === "restore") {
      await tx.orderReview.update({ where: { id: data.reviewId }, data: { action: "INCOMPLETE_REVERSED" } });
    }
    await tx.orderReview.create({ data: {
      orderId, actorId: actor.userId, previousStatus: "PENDING", nextStatus: "PENDING",
      action: data.action === "restore" ? "PAYMENT_RESTORED" : incompleteAction,
      note: data.action === "restore" ? "Volvió a Abonos por verificar." :
        data.reason === "Otro" ? "Otro · " + data.detail : data.reason,
    } });
  });
}
