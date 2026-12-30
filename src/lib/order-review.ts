import type { OrderStatus, PrismaClient } from "@prisma/client";
import { confirmSale, loadOrder, messengerAssistance, staffPayment, SettlementError, updateReceipt } from "./astra-settlement";
import { ownsPaymentChat, paymentChannel, validPaymentProof, type PaymentChannel } from "./advisor-payment";
import { notifyWebChat } from "./web-chat";
import { z } from "zod";
import { incompleteAction } from "./payment-queues";
import { isSimulation } from "./order-scope";
import {fieldsSchema, receiptBankLabel} from "./receipt-fields";
import { receiptBalance } from "./payment-balance";
import {paymentEvidence, recognizedMethod} from "./payment-evidence";
import {operationKey} from "./astra-settlement";

const advisorReview = z.object({
  channel: paymentChannel.default("WEB"),
  conversationId: z.string().min(1).max(200),
  orderId: z.string().min(1).max(200),
  proofId: z.string().min(1).max(300),
  verifiedInBank: z.literal(true),
  payment: staffPayment,
}).strict();

export async function reviewChatPayment(db: PrismaClient, actorId: string, data: unknown) {
  const parsed = advisorReview.safeParse(data);
  if (!parsed.success) throw new OrderReviewError("Verifica el abono en la app e ingresa el medio, el importe y la operación de 6 a 64 caracteres.");
  const { channel, conversationId, orderId, proofId, payment } = parsed.data;
  return reviewOrder(db, { actorId, orderId, payment, action: "PAYMENT_CONFIRMED",
    advisor: { channel, conversationId, proofId }, note: "Asesora asignada · Abono comprobado en la app de la tienda" });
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
  advisor?: { channel: PaymentChannel; conversationId: string; proofId: string };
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
  const messenger = input.advisor?.channel==="MESSENGER" ? "agent" : origin?.referral ? await messengerAssistance(origin.referral) : direct ?
    direct.outgoingId ? await messengerAssistance({conversationId:direct.conversationId,outboundId:direct.outgoingId,
      from:direct.createdAt}) : "unknown" : undefined;
  const changed = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await loadOrder(tx, input.orderId);
    if (!order) throw new OrderReviewError("No se encontró el pedido.");
    if ((isSimulation(order) || order.adminNotes?.includes("PRUEBA BC AUTORIZADA - NO COBRAR NI DESPACHAR")) && !["NOTE", "CANCELED"].includes(input.action)) {
      throw new OrderReviewError("Este pedido es de prueba: solo permite notas o cancelación.");
    }
    const transition = input.action === "NOTE" ? null : transitions[input.action];
    if (transition && !transition.from.includes(order.status)) {
      throw new OrderReviewError("El estado del pedido cambió o no permite esta acción. Actualiza la página y revisa el pedido.");
    }
    const nextStatus = transition?.to ?? order.status;
    const sale = order.astraSale;
    if (input.advisor) {
      const { channel, conversationId, proofId } = input.advisor;
      if (await tx.orderReview.findFirst({where:{orderId:order.id,action:incompleteAction}}))
        throw new OrderReviewError("Restaura el aviso desde Pagos no completados antes de verificarlo.");
      if (!review || sale?.channel !== channel || sale.conversationId !== conversationId ||
          !sale.paymentReportedAt || sale.settlementKey || sale.confirmedAt)
        throw new OrderReviewError("El pedido no tiene un abono pendiente de revisión en este chat.");
      if (!await ownsPaymentChat(tx,channel,conversationId,input.actorId,true) ||
          !await tx.user.findFirst({where:{id:input.actorId,role:"ASESOR"},select:{id:true}}))
        throw new OrderReviewError("Solo la asesora que atiende este chat puede confirmar el abono.");
      if (!await validPaymentProof(tx,channel,conversationId,order.id,proofId))
        throw new OrderReviewError("Falta la foto o el PDF del comprobante vinculado al pedido.");
    }
    if (sale && input.action === "PAYMENT_CONFIRMED") {
      if (!review) throw new OrderReviewError("Completa el medio, el importe y la operación verificados en la cuenta receptora.");
      try {
        await confirmSale(tx, order, review, "STAFF", new Date(), messenger, input.advisor ? input.actorId : undefined);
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

export async function listChatPayments(db: PrismaClient, actorId: string, conversationId: string, channel: PaymentChannel = "WEB") {
  return db.$transaction(async tx => {
    if (!await ownsPaymentChat(tx,channel,conversationId,actorId)) return [];
    const rows = await tx.astraSale.findMany({
      where:{channel,conversationId,confirmedAt:null,settlementKey:null,paymentReportedAt:{not:null},
        order:{status:"PENDING",isTest:false,currencySymbol:"PEN",reviews:{none:{action:incompleteAction}}}},
      select:{orderId:true,reportedMethod:true,shippingCents:true,order:{select:{orderNumber:true,total:true,customerAddress:true,deliveryType:true}},
        handoff:{select:{kind:true,shippingCents:true}},
        proofs:{where:{kind:{in:channel==="WEB"?["IMAGE"]:["IMAGE","PDF"]},channel,conversationId},orderBy:{receivedAt:"desc"},
          select:{id:true,detectedMethod:true,receiptDetails:true}}},
      orderBy:{createdAt:"desc"},
    });
    const visible=rows.filter(row=>row.proofs.length && !(row.handoff?.kind==="shipping" && row.handoff.shippingCents==null));
    return Promise.all(visible.map(async row=>{
      const evidence=paymentEvidence(row);
      const proof=row.proofs.find(p=>fieldsSchema.safeParse(p.receiptDetails).data?.warning)??row.proofs.find(recognizedMethod)??row.proofs[0],parsed=fieldsSchema.safeParse(proof.receiptDetails);
      const details=parsed.success?parsed.data:null;
      const duplicate=!!details?.duplicate || (details?.operation?!!await tx.astraSale.findUnique({
        where:{settlementKey:operationKey(details.operation)},select:{orderId:true}
      }):false);
      return {orderId:row.orderId,number:row.order.orderNumber,proofId:proof.id,total:Number(row.order.total).toFixed(2),
        pickup:channel === "WEB" && row.order.deliveryType === "PICKUP" && row.handoff?.kind !== "pickup_shipping",
        localDelivery:channel === "WEB" && row.order.customerAddress?.startsWith("Delivery · ") ?
          {address:row.order.customerAddress, freight:(row.shippingCents/100).toFixed(2),
            subtotal:((Math.round(Number(row.order.total)*100)-row.shippingCents)/100).toFixed(2)} : undefined,
        ...(channel==="WEB" && row.order.customerAddress?.startsWith("Shalom · ") ? {shalom:row.order.customerAddress, shalomTransferCents:row.shippingCents} : {}),
        balance:duplicate ? {review:true as const} : receiptBalance(Math.round(Number(row.order.total)*100),row.proofs),
        method:evidence.key==="conflict" || duplicate ? null : recognizedMethod(proof),
        evidence,details:details?{...details,bankLabel:receiptBankLabel(details),duplicate}:null};
    }));
  });
}
