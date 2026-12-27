import type { Prisma } from "@prisma/client";
import { paymentNotice } from "./astra-wallet";
import { collectProof } from "./astra-collection";
import { managedAction } from "./managed-orders";
import { realOrders } from "./order-scope";

export const reviewQueue: Prisma.OrderWhereInput = {
  reviews: { none: { action: managedAction } },
  ...realOrders, status: "PENDING", currencySymbol: "PEN",
  astraSale: { is: { paymentReportedAt: { not: null }, confirmedAt: null, settlementKey: null } },
};

// Only the customer's own WEB conversation can select a receipt. With no
// number, require a single recent order, even if another was paid or cancelled.
export const recentOrders = (conversationId: string, now = Date.now()) => ({
  conversationId, createdAt: { gte: new Date(now - 86400000) },
});

// The caller holds the web conversation lock. Repeated reports must not
// reorder the queue or change a payment marked as reviewed by the store.
export async function registerPaymentNotice(tx: Prisma.TransactionClient, conversationId: string, raw: string, at: Date) {
  const notice = paymentNotice(raw);
  if (!notice) return;
  const sales = await tx.astraSale.findMany({
    where: {channel:"WEB",...(notice.number ? { conversationId, order: { orderNumber: notice.number } } :
      {...recentOrders(conversationId, +at),order:{isTest:false}})},
    select: { orderId: true, receiptId: true, order: { select: { status: true, isTest: true, currencySymbol: true } } },
    take: 2,
  });
  if (sales.length !== 1) return;
  const [sale] = sales;
  if (sale.order.status !== "PENDING" || sale.order.isTest || sale.order.currencySymbol !== "PEN") return;
  const receipt = await tx.chatMessage.findFirst({ where: { id: sale.receiptId, conversationId,
    direction: "INBOUND", senderType: "CUSTOMER" }, select: { status: true } });
  if (!receipt || receipt.status === "deleted" || receipt.status === "failed") return;
  await collectProof(tx,{channel:"WEB",conversationId,messageId:sale.receiptId,text:raw,receivedAt:at,files:[]});
}
