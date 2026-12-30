import type { Prisma } from "@prisma/client";
import { advisorConversationScope } from "./conversation-assignment";
import { managedAction, managedUnpaid, incompleteAction } from "./managed-orders";
import { realOrders } from "./order-scope";

export { incompleteAction };
export const reportedOrders: Prisma.OrderWhereInput = {
  ...realOrders, status: "PENDING", currencySymbol: "PEN",
  astraSale: { is: { paymentReportedAt: { not: null }, confirmedAt: null, settlementKey: null } },
  reviews: { none: { action: managedAction } },
};
export const reviewQueue: Prisma.OrderWhereInput = {
  ...reportedOrders, reviews: { none: { action: { in: [managedAction, incompleteAction] } } },
};
// Managing a shipment does not confirm the deposit. Only the admin list and
// badge include these orders. Archiving and advisor access still use reviewQueue.
export const adminReviewQueue: Prisma.OrderWhereInput = { OR: [reviewQueue, managedUnpaid] };
export const incompleteQueue: Prisma.OrderWhereInput = {
  ...reportedOrders, reviews: { none: { action: managedAction }, some: { action: incompleteAction } },
};

// AstraSale has no FK to the inbox. Match both the channel and conversation in
// the same transaction, using only the IDs that actually have a payment notice.
export async function advisorReviewScope(tx: Prisma.TransactionClient, advisorId: string, where = reportedOrders) {
  const sales = await tx.astraSale.findMany({
    where: { order: { is: where } }, select: { orderId: true, conversationId: true, channel: true },
  });
  const ids = sales.filter(s => s.channel === "WEB" || s.channel === "WHATSAPP").map(s => s.conversationId);
  const socialIds = sales.filter(s => s.channel === "MESSENGER").map(s => s.conversationId);
  const chats = ids.length ? await tx.conversation.findMany({
    where: { id: { in: ids }, channel: { in: ["WEB", "WHATSAPP"] }, AND: [advisorConversationScope(advisorId)],
      contact: { is: { OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "SIMULATOR:" } } }] } } },
    select: { id: true, channel: true },
  }) : [];
  const social = socialIds.length ? await tx.socialAdvisorQueue.findMany({
    where: { channel: "messenger", OR: [{ advisorId }, { advisorId: null }], conversationId: { in: socialIds } }, select: { conversationId: true },
  }) : [];
  const visible = new Set([...chats.map(c => c.channel + ":" + c.id), ...social.map(c => "MESSENGER:" + c.conversationId)]);
  return sales.filter(s => visible.has(s.channel + ":" + s.conversationId)).map(s => s.orderId);
}
