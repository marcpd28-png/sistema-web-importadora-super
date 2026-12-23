import type { OrderStatus, PrismaClient } from "@prisma/client";
import { confirmSale, loadOrder, messengerAssistance, staffPayment, SettlementError, updateReceipt } from "./astra-settlement";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { z } from "zod";

const advisorReview = z.object({
  conversationId: z.string().min(1).max(200),
  orderId: z.string().min(1).max(200),
  proofId: z.string().min(1).max(300),
  verifiedInBank: z.literal(true),
  payment: staffPayment,
}).strict();

export async function reviewWebPayment(db: PrismaClient, actorId: string, data: unknown) {
  const parsed = advisorReview.safeParse(data);
  if (!parsed.success) throw new OrderReviewError("Verifica el abono en la app e ingresa el medio, el importe y la operación de 6 a 64 caracteres.");
  const { conversationId, orderId, proofId, payment } = parsed.data;
  return reviewOrder(db, { actorId, orderId, payment, action: "PAYMENT_CONFIRMED",
    advisor: { conversationId, proofId }, note: "Asesora asignada · Abono comprobado en la app de la tienda" });
}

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
  advisor?: { conversationId: string; proofId: string };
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
    if (input.advisor) {
      const { conversationId, proofId } = input.advisor;
      if (!review || sale?.channel !== "WEB" || sale.conversationId !== conversationId ||
          !sale.paymentReportedAt || sale.settlementKey || sale.confirmedAt)
        throw new OrderReviewError("El pedido no tiene un abono pendiente de revisión en este chat.");
      const chat = await lockWebChat(tx, conversationId);
      if (!chat || chat.assignedUserId !== input.actorId || chat.botEnabled || chat.status !== "ATENDIENDO" ||
          !await tx.user.findFirst({where:{id:input.actorId,role:"ASESOR"},select:{id:true}}))
        throw new OrderReviewError("Solo la asesora que atiende este chat puede confirmar el abono.");
      const proof = await tx.astraProof.findFirst({where:{id:proofId,orderId:order.id,conversationId,
        channel:"WEB",kind:"IMAGE"},select:{messageId:true}});
      if (!proof || !/^shop:photo-[a-f0-9]{64}:0$/.test(proof.messageId) ||
          !await tx.chatMessage.findFirst({where:{id:proof.messageId,conversationId,senderType:"CUSTOMER",
            direction:"INBOUND",messageType:"IMAGE",OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},select:{id:true}}))
        throw new OrderReviewError("Falta la foto del comprobante vinculada al pedido.");
    }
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

export async function listWebPayments(db: PrismaClient, actorId: string, conversationId: string) {
  return db.$transaction(async tx => {
    const chat = await tx.conversation.findFirst({where:{id:conversationId,channel:"WEB",
      assignedUserId:actorId,botEnabled:false,status:"ATENDIENDO"},select:{id:true}});
    if (!chat) return [];
    const rows = await tx.astraSale.findMany({
      where:{channel:"WEB",conversationId,confirmedAt:null,settlementKey:null,paymentReportedAt:{not:null},
        order:{status:"PENDING",isTest:false,currencySymbol:"PEN"}},
      select:{orderId:true,order:{select:{orderNumber:true,total:true}},
        handoff:{select:{kind:true,shippingCents:true}},
        proofs:{where:{kind:"IMAGE",channel:"WEB",conversationId},orderBy:{receivedAt:"desc"},take:1,select:{id:true}}},
      orderBy:{createdAt:"desc"},
    });
    return rows.flatMap(row => !row.proofs.length || (row.handoff?.kind==="shipping" && row.handoff.shippingCents==null)
      ? [] : [{orderId:row.orderId,number:row.order.orderNumber,proofId:row.proofs[0].id,total:Number(row.order.total).toFixed(2)}]);
  });
}
