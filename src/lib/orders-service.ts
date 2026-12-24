import { prisma } from "@/lib/prisma";
import type { OrderStatus, Prisma } from "@prisma/client";
import { reviewQueue } from "./astra-payment-review";
import { realOrders } from "./order-scope";

export async function getAdminOrders(input: { page?: number; status: OrderStatus | "all" | "REVIEW"; proof?: "with" | "without" }) {
  const pageSize = 10;
  const withProof: Prisma.OrderWhereInput = { AND: [reviewQueue, { astraSale: { is: { proofs: { some: {} } } } }] };
  const withoutProof: Prisma.OrderWhereInput = { AND: [reviewQueue, { astraSale: { is: { proofs: { none: {} } } } }] };
  const where: Prisma.OrderWhereInput = input.status === "REVIEW"
    ? input.proof === "with" ? withProof : input.proof === "without" ? withoutProof : reviewQueue
    : input.status === "all" ? realOrders : { ...realOrders, status: input.status };

  // A new attachment or settlement must not land between the counters and the list.
  return prisma.$transaction(async tx => {
    const groups = await tx.order.groupBy({ by: ["status"], where: realOrders, _count: true });
    const stats = { all: 0, PAID: 0, PENDING: 0, SHIPPED: 0, DELIVERED: 0, CANCELED: 0, FAILED: 0,
      REVIEW: await tx.order.count({ where: reviewQueue }), withProof: await tx.order.count({ where: withProof }) };
    for (const row of groups) {
      stats.all += row._count;
      stats[row.status] = row._count;
    }
    const totalResults = input.status === "REVIEW" && input.proof
      ? input.proof === "with" ? stats.withProof : stats.REVIEW - stats.withProof
      : stats[input.status];
    const totalPages = Math.max(1, Math.ceil(totalResults / pageSize));
    const requested = input.page ?? 1;
    const page = Number.isSafeInteger(requested) ? Math.min(totalPages, Math.max(1, requested)) : 1;
    const orders = await tx.order.findMany({
      where,
      orderBy: input.status === "REVIEW" ? [{ astraSale: { paymentReportedAt: "asc" } }, { id: "asc" }]
        : [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        items: { select: { quantity: true } },
        astraSale: { select: { conversationId: true, channel: true, paymentReportedAt: true, reportedMethod: true,
          proofs: { orderBy: { receivedAt: "desc" }, select: {
            id: true, conversationId: true, channel: true, messageId: true, attachmentId: true, kind: true,
          } },
        } },
      },
    });

    return {
      orders: orders.map(o => ({ ...o, itemCount: o.items.reduce((sum, i) => sum + i.quantity, 0) })),
      totalResults, totalPages, page, pageSize, stats,
    };
  }, { isolationLevel: "RepeatableRead" });
}
