import { proofFiles } from "./astra-collection";
import { prisma } from "@/lib/prisma";
import type { OrderStatus, Prisma } from "@prisma/client";
import { adminReviewQueue, advisorReviewScope, incompleteAction, incompleteQueue, reviewQueue } from "./payment-queues";
import { managedAction, managedUnpaid } from "./managed-orders";
import { realOrders } from "./order-scope";
import { paymentEvidence, type MethodKey } from "./payment-evidence";

type OrdersInput = {
  advisorId?: string;
  incomplete?: boolean;
  expandReview?: boolean;
  page?: number;
  status: OrderStatus | "all" | "REVIEW";
  proof?: "with" | "without";
  method?: MethodKey;
  management?: "active" | "managed";
  query?: string;
};

export function lastPaymentActivity(sale: {
  paymentReportedAt: Date | null;
  proofs: readonly { receivedAt: Date }[];
}) {
  return sale.proofs.reduce<Date | null>((latest, file) =>
    !latest || file.receivedAt > latest ? file.receivedAt : latest, sale.paymentReportedAt);
}

export async function getAdminOrders(input: OrdersInput, db = prisma) {
  const reviewing = input.status === "REVIEW";
  const pageSize = reviewing ? 25 : 10;
  const advisor = input.advisorId !== undefined;
  if (advisor && (!input.advisorId || !reviewing)) throw Error("Consulta de abonos inválida.");
  // A new attachment or settlement must not land between the counters and the list.
  return db.$transaction(async tx => {
    const scope = input.advisorId ? { id: { in: await advisorReviewScope(tx, input.advisorId) } } : {};
    const active = advisor ? { ...reviewQueue, ...scope } : adminReviewQueue;
    const archived = { ...incompleteQueue, ...scope };
    const queue = input.incomplete ? archived : advisor ? active :
      input.management === "managed" ? managedUnpaid : input.management === "active" ? reviewQueue : active;
    const groups = advisor ? [] : await tx.order.groupBy({ by: ["status"], where: realOrders, _count: true });
    const incomplete = reviewing ? await tx.order.count({ where: archived }) : 0;
    const stats = { all: 0, PAID: 0, PENDING: 0, SHIPPED: 0, DELIVERED: 0, CANCELED: 0, FAILED: 0,
      REVIEW: await tx.order.count({ where: active }) };
    for (const row of groups) {
      stats.all += row._count;
      stats[row.status] = row._count;
    }
    const awaiting = !advisor && reviewing ? await tx.order.count({ where: managedUnpaid }) : 0;
    const unassigned = !advisor && reviewing ? await tx.astraProof.count({
      where: { ...proofFiles, orderId: null, receivedAt: { lte: new Date() } },
    }) : 0;
    const selected: { id: string; time: number }[] = [];
    if (reviewing) {
      const constraints: Prisma.OrderWhereInput[] = [queue];
      const query = input.query?.trim().slice(0, 100);
      if (query) {
        const term = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
        constraints.push({ OR: [{ orderNumber: term }, { customerName: term }, { customerPhone: term }] });
      }
      // The first report is immutable. Sort by the newest file too, before
      // slicing the page, so a second deposit on an old order resurfaces.
      const candidates = await tx.order.findMany({
        where: { AND: constraints },
        select: { id: true, createdAt: true, astraSale: { select: {
          paymentReportedAt: true, reportedMethod: true,
          proofs: { where: proofFiles, select: { detectedMethod: true, receiptDetails: !!input.method, receivedAt: true },
            orderBy: { receivedAt: "desc" }, take: input.method ? undefined : 1 },
        } } },
      });
      for (const row of candidates) {
        const sale = row.astraSale;
        if (!sale) continue;
        const hasProof = sale.proofs.length > 0;
        if (input.proof && hasProof !== (input.proof === "with")) continue;
        if (input.method && paymentEvidence(sale).key !== input.method) continue;
        selected.push({ id: row.id, time: +(lastPaymentActivity(sale) ?? row.createdAt) });
      }
      selected.sort((a, b) => b.time - a.time || b.id.localeCompare(a.id));
    }
    const totalResults = input.status === "REVIEW" ? selected.length : stats[input.status];
    const totalPages = Math.max(1, Math.ceil(totalResults / pageSize));
    const requested = input.page ?? 1;
    const page = Number.isSafeInteger(requested) ? Math.min(totalPages, Math.max(1, requested)) : 1;
    const skip = reviewing && input.expandReview ? 0 : (page - 1) * pageSize;
    const ids = selected.slice(skip, page * pageSize).map(row => row.id);
    const where: Prisma.OrderWhereInput = input.status === "REVIEW" ? { id: { in: ids } } :
      input.status === "all" ? realOrders : { ...realOrders, status: input.status };
    const orders = await tx.order.findMany({
      where,
      orderBy: reviewing ? undefined : [{ createdAt: "desc" }, { id: "desc" }],
      skip: reviewing ? 0 : skip,
      take: reviewing ? ids.length : pageSize,
      include: {
        reviews: { where:{action: { in: [managedAction, incompleteAction] }}, select:{id:true,action:true,note:true,createdAt:true} },
        items: { select: { quantity: true } },
        astraSale: { select: { conversationId: true, channel: true, receiptId: true, paymentReportedAt: true, reportedMethod: true,
          handoff: { select: { kind: true, closedAt: true } },
          proofs: { where: proofFiles, orderBy: [{ receivedAt: "asc" }, { id: "asc" }], select: {
            receiptDetails: input.status === "REVIEW",
            id: true, conversationId: true, channel: true, messageId: true, attachmentId: true, kind: true, detectedMethod: true, receivedAt: true,
          } },
        } },
      },
    });

    if (reviewing) {
      const rank = new Map(ids.map((id, index) => [id, index]));
      orders.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    }
    return {
      orders: orders.map(o => ({ ...o, itemCount: o.items.reduce((sum, i) => sum + i.quantity, 0) })),
      totalResults, totalPages, page, pageSize, stats, incomplete, unassigned, awaiting,
    };
  }, { isolationLevel: "RepeatableRead" });
}
