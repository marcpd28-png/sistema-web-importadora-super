import type { Prisma } from "@prisma/client";
import { paymentNotice } from "./astra-wallet";

export const reviewQueue: Prisma.OrderWhereInput = {
  status: "PENDING", isTest: false, currencySymbol: "PEN",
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
    where: notice.number ? { conversationId, order: { orderNumber: notice.number } } : recentOrders(conversationId, +at),
    select: { orderId: true, receiptId: true, order: { select: { status: true, isTest: true, currencySymbol: true } } },
    take: 2,
  });
  if (sales.length !== 1) return;
  const [sale] = sales;
  if (sale.order.status !== "PENDING" || sale.order.isTest || sale.order.currencySymbol !== "PEN") return;
  const receipt = await tx.chatMessage.findFirst({ where: { id: sale.receiptId, conversationId,
    direction: "INBOUND", senderType: "CUSTOMER" }, select: { status: true } });
  if (!receipt || receipt.status === "deleted" || receipt.status === "failed") return;
  if(notice.method) await tx.astraSale.updateMany({where:{channel:"WEB",orderId:sale.orderId,confirmedAt:null,settlementKey:null,
    reportedMethod:null,paymentReportedAt:{not:null},order:{status:"PENDING"}},data:{reportedMethod:notice.method}});
  await tx.astraSale.updateMany({ where: { orderId: sale.orderId, confirmedAt: null,
    settlementKey: null, paymentReportedAt: null }, data: { paymentReportedAt: at, reportedMethod: notice.method } });
}
