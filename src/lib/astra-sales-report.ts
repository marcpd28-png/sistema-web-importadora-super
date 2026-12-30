import { proofFiles } from "./astra-collection";
import type { Prisma, PrismaClient } from "@prisma/client";
import { incompleteAction } from "./payment-queues";
import { chatOrderCode } from "./chat-order-code";
import { realOrders } from "./order-scope";

export const attributionLabels = {
  ASTRA_ONLY: "Superbot sin intervención humana",
  ASTRA_REVIEWED: "Superbot con abono revisado",
  ASSISTED: "Con atención del equipo",
  DIRECT: "Compra directa",
  UNVERIFIED: "Sin atribución verificable",
} as const;

export async function salesReport(db: PrismaClient, period: string, page: number, group?: string, now = new Date(), channel?:string, filePage = 1, search = "") {
  const days = period === "hoy" ? 1 : period === "7" ? 7 : period === "30" ? 30 : 0;
  const lima = new Date(+now - 5 * 3600000);
  const start = new Date(Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() - days + 1, 5));
  const range = { ...(days ? { gte: start } : {}), lte: now };
  const source = channel ? {channel} : {};
  const query = search.trim().slice(0, 100);
  const term = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  const valid: Prisma.OrderWhereInput = {
    AND: [
      realOrders,
      { OR: [{ adminNotes: null }, { NOT: { adminNotes: { contains: "PRUEBA BC AUTORIZADA" } } }] },
      ...(query ? [{ OR: [{ orderNumber: term }, { customerName: term }, { customerPhone: term }] }] : []),
    ],
    currencySymbol: "PEN", astraSale: { is: source },
  };
  const paid: Prisma.OrderWhereInput = { ...valid, status: { in: ["PAID", "SHIPPED", "DELIVERED"] },
    astraSale: { is: { ...source, confirmedAt: range, settlementKey: { not: null } } } };
  const confirmed = (attribution: string): Prisma.OrderWhereInput => ({ AND: [paid, {
    astraSale: { is: { attribution, ...(attribution === "ASTRA_ONLY" ? { paymentSource: "BANK", hadAgent: false } : {}) } },
  }] });
  const pending: Prisma.OrderWhereInput = { ...valid, createdAt: range, status: "PENDING" };
  const keys = Object.keys(attributionLabels) as Array<keyof typeof attributionLabels>;
  const review:Prisma.OrderWhereInput={...valid,status:"PENDING",reviews:{none:{action:incompleteAction}},astraSale:{is:{...source,
    paymentReportedAt:range,confirmedAt:null,settlementKey:null}}};
  const filter = group === "review" ? review : group === "paid" ? paid : group === "pending" ? pending : group && Object.hasOwn(attributionLabels, group) ? confirmed(group) :
    { ...valid, OR: [{ createdAt: range }, paid] };
  return db.$transaction(async tx => {
    const stats = await Promise.all(keys.map(async key => {
      const row = await tx.order.aggregate({ where: confirmed(key), _sum: { total: true }, _count: true });
      return { key, label: attributionLabels[key], count: row._count, amount: Number(row._sum.total ?? 0) };
    }));
    const total = await tx.order.count({ where: filter });
    const pages = Math.max(1, Math.ceil(total / 40));
    const current = Math.max(1, Math.min(pages, Number.isSafeInteger(page) ? page : 1));
    const orders = await tx.order.findMany({ where: filter, orderBy:
      group === "paid" || (group && Object.hasOwn(attributionLabels, group))
        ? [{ astraSale: { confirmedAt: "desc" } }, { id: "desc" }]
        : [{ createdAt: "desc" }, { id: "desc" }],
      take: 40, skip: (current - 1) * 40, select: { id: true, orderNumber: true, total: true, status: true,
        customerName:true, customerPhone:true, paymentMethod: true, createdAt: true, astraSale: { select: { attribution: true, conversationId: true,
          channel:true,paymentSource:true,settlementKey:true,handoff:{select:{kind:true,closedAt:true,shippingCents:true}},receiptId:true,paymentReportedAt:true,reportedMethod:true,proofs:{where:proofFiles,orderBy:{receivedAt:"desc"}},
          confirmedAt: true, referralId: true, webOffer: true, hadAgent: true } } } });
    const rows = orders.map(order => {
      // Only pass the eligibility flags to the view. The private endpoint rechecks access at click time.
      const { settlementKey, paymentSource, ...sale } = order.astraSale!;
      const paid = !!sale.confirmedAt && sale.confirmedAt <= now && !!settlementKey &&
        ["PAID", "SHIPPED", "DELIVERED"].includes(order.status);
      const canShare = paid && !!order.paymentMethod && !!order.orderNumber && chatOrderCode.test(order.orderNumber)
        && ["WEB", "MESSENGER", "WHATSAPP"].includes(sale.channel)
        && (paymentSource === "STAFF" || paymentSource === "BANK");
      return { ...order, astraSale: sale, paid, canShare };
    });
    const waiting = await tx.order.count({ where: pending });
    const received = await tx.order.count({ where: { ...valid, createdAt: range } });
    const reviews=await tx.order.count({where:review});
    const closed=await tx.order.aggregate({where:paid,_sum:{total:true},_count:true});
    const fileFilter = { ...source, ...proofFiles, orderId: null, receivedAt: range };
    const fileCount = await tx.astraProof.count({ where: fileFilter });
    const filePages = Math.max(1, Math.ceil(fileCount / 25));
    const currentFilePage = Math.max(1, Math.min(filePages, Number.isSafeInteger(filePage) ? filePage : 1));
    const unattached = await tx.astraProof.findMany({
      where: fileFilter, orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      skip: (currentFilePage - 1) * 25, take: 25,
    });
    const checkouts=await tx.astraCheckout.findMany({where:{id:{in:rows.flatMap(row=>
      [row.astraSale!.receiptId,"shop-status-paid-"+row.id,"shop-status-cancel-"+row.id])}},
      select:{id:true,status:true}});
    return { stats, total, rows, pages, current, waiting, received,reviews,unattached,checkouts,
      fileCount, filePages, currentFilePage,
      closed:closed._count,amount:Number(closed._sum.total||0) };
  }, { isolationLevel: "RepeatableRead" });
}
