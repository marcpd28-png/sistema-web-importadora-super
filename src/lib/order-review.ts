import type { OrderStatus, PrismaClient } from "@prisma/client";
import { confirmSale, loadOrder, messengerAssistance, staffPayment, SettlementError, updateReceipt } from "./astra-settlement";
import { notifyWebChat } from "./web-chat";

type ReviewAction = "PAYMENT_CONFIRMED" | "SHIPPED" | "DELIVERED" | "CANCELED" | "NOTE";
export class OrderReviewError extends Error {}
const transitions: Record<Exclude<ReviewAction, "NOTE">, { from: OrderStatus[]; to: OrderStatus }> = {
  PAYMENT_CONFIRMED: { from: ["PENDING"], to: "PAID" },
  SHIPPED: { from: ["PAID"], to: "SHIPPED" },
  DELIVERED: { from: ["SHIPPED"], to: "DELIVERED" },
  CANCELED: { from: ["PENDING", "PAID", "FAILED"], to: "CANCELED" },
};

/** Human review only: no bank verification or inventory movement is implied. */
export async function reviewOrder(db: PrismaClient, input: {
  orderId: string; actorId: string; action: ReviewAction; note?: string;
  payment?: { method: string; reference: string; amountCents: number };
}) {
  const parsed = staffPayment.safeParse(input.payment);
  const review = input.action === "PAYMENT_CONFIRMED" && parsed.success ? parsed.data : null;
  const note = [input.note?.trim(), review && ("Abono verificado en " + review.method + " · Operación " + review.reference)]
    .filter(Boolean).join("\n");
  if (!input.actorId || !input.orderId || note.length > 4000) throw new OrderReviewError("Datos de revisión inválidos; la nota admite hasta 4000 caracteres.");
  if ((input.action === "PAYMENT_CONFIRMED" || input.action === "CANCELED" || input.action === "NOTE") && !note) {
    throw new OrderReviewError(input.action === "PAYMENT_CONFIRMED" ? "Indica la referencia del abono que verificaste en la cuenta receptora." : "Escribe una nota para registrar esta acción.");
  }
  const origin = review ? await db.astraSale.findUnique({ where: { orderId: input.orderId }, include: { referral: true } }) : null;
  const direct = origin?.channel === "MESSENGER" ? await db.astraCheckout.findUnique({where:{id:origin.receiptId}}) : null;
  const messenger = origin?.referral ? await messengerAssistance(origin.referral) : direct ?
    direct.outgoingId ? await messengerAssistance({conversationId:direct.conversationId,outboundId:direct.outgoingId,
      from:direct.createdAt}) : "unknown" : undefined;
  const changed = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await loadOrder(tx, input.orderId);
    if (!order) throw new OrderReviewError("No se encontró el pedido.");
    if ((order.isTest || order.adminNotes?.includes("PRUEBA BC AUTORIZADA - NO COBRAR NI DESPACHAR")) && !["NOTE", "CANCELED"].includes(input.action)) {
      throw new OrderReviewError("Este pedido es de prueba: solo permite notas o cancelación.");
    }
    const transition = input.action === "NOTE" ? null : transitions[input.action];
    if (transition && !transition.from.includes(order.status)) {
      throw new OrderReviewError("El estado del pedido cambió o no permite esta acción. Actualiza la página y revisa el pedido.");
    }
    const nextStatus = transition?.to ?? order.status;
    const sale = order.astraSale;
    if (sale && input.action === "PAYMENT_CONFIRMED") {
      if (!review) throw new OrderReviewError("Completa el medio, el importe y la operación verificados en la cuenta receptora.");
      try {
        await confirmSale(tx, order, review, "STAFF", new Date(), messenger);
      } catch (error) {
        if (error instanceof SettlementError) throw new OrderReviewError(error.message);
        throw error;
      }
    }
    if (sale && input.action === "CANCELED") {
      await updateReceipt(tx, sale, "El pedido " + order.orderNumber +
        " fue cancelado." + (sale.confirmedAt ? " La devolución del dinero se verifica por separado." : ""), "cancel");
    }
    await tx.orderReview.create({ data: { orderId: order.id, actorId: input.actorId, action: input.action,
      previousStatus: order.status, nextStatus, note } });
    await tx.order.update({ where: { id: order.id }, data: { status: nextStatus,
      ...(note ? { adminNotes: [order.adminNotes, note].filter(Boolean).join("\n") } : {}),
    } });
    if (sale && (input.action === "PAYMENT_CONFIRMED" || input.action === "CANCELED")) return sale.conversationId;
  });
  if (changed) notifyWebChat(changed);
}
