import type { Prisma, PrismaClient } from "@prisma/client";
import { realOrders } from "./order-scope";

export const incompleteAction = "PAYMENT_INCOMPLETE";
export const managedAction = "MANAGED";
const managed = { action: managedAction };
const eligible: Prisma.OrderWhereInput = {
  ...realOrders, currencySymbol: "PEN",
  OR: [{adminNotes:null}, {adminNotes:{not:{contains:"PRUEBA BC AUTORIZADA - NO COBRAR NI DESPACHAR"}}}],
  status: { in: ["PENDING", "PAID", "SHIPPED", "DELIVERED"] },
  astraSale: { isNot: null },
};
export const managedUnpaid: Prisma.OrderWhereInput = {
  ...eligible, status: "PENDING", reviews: { some: managed },
};
export class ManagementError extends Error {}

// Shipping recorded by staff is independent of settlement and customer notifications.
export async function setManaged(db: PrismaClient, actorId: string, orderId: string, undoId: string | null) {
  if (!actorId || typeof orderId !== "string" || !orderId || orderId.length > 200 ||
      (undoId !== null && (typeof undoId !== "string" || !undoId || undoId.length > 200))) {
    throw new ManagementError("Datos de gestión inválidos.");
  }
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findFirst({
      where: { ...eligible, id: orderId, ...(undoId === null ? { NOT: { status: "PENDING", reviews: { some: { action: incompleteAction } } } } : {}) },
      select: { status: true, reviews: { where: managed, select: { id: true }, take: 1 },
        astraSale: { select: { paymentReportedAt: true, confirmedAt: true, settlementKey: true } } },
    });
    if (!order?.astraSale) throw new ManagementError("El pedido ya no está disponible para esta acción.");
    const [active] = order.reviews;
    const sale = order.astraSale;
    if (undoId !== null) {
      // Keep the original actor and timestamp, and reject stale undo buttons.
      if (active?.id !== undoId) throw new ManagementError("La gestión cambió. Actualiza la lista.");
      await tx.orderReview.update({ where: { id: undoId }, data: { action: "MANAGED_REVERSED" } });
    } else {
      if (active) return;
      if (order.status === "PENDING" && (!sale.paymentReportedAt || sale.confirmedAt || sale.settlementKey))
        throw new ManagementError("Este pedido no tiene un aviso de pago pendiente.");
    }
    await tx.orderReview.create({ data: {
      orderId, actorId, action: undoId ? "UNDO_MANAGED" : managedAction,
      previousStatus: order.status, nextStatus: order.status,
      note: undoId ? "Se deshizo la gestión del envío." : "El equipo indicó que ya envió el pedido.",
    } });
  });
}

export function salesMonth(value?: string, now = new Date()) {
  const current = new Date(+now - 5 * 3600000).toISOString().slice(0,7);
  const month = value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) && value <= current ? value : current;
  const [year, m] = month.split("-").map(Number);
  const local = (offset: number) => new Date(Date.UTC(year, m-1+offset, 1, 5));
  return { month, current, start: local(0), end: local(1),
    previous: local(-1).toISOString().slice(0,7), next: local(1).toISOString().slice(0,7) };
}

export type SoldView = "sold" | "astra" | "unverified";
export async function soldReport(db: PrismaClient, view: SoldView, month?: string, requested = 1, now = new Date()) {
  const period = salesMonth(month, now);
  const range = { gte: period.start, lt: period.end, lte: now };
  const monthMark = { ...managed, createdAt: range };
  const shipped = { ...eligible, reviews: { some: monthMark } };
  // Match the attribution and settlement rules of the existing ASTRA sales report.
  const bot: Prisma.OrderWhereInput = {
    ...eligible, status: { in: ["PAID","SHIPPED","DELIVERED"] },
    astraSale: { is: { settlementKey: { not:null }, confirmedAt: range, OR: [
      { attribution: "ASTRA_ONLY", paymentSource: "BANK", hadAgent: false },
      { attribution: "ASTRA_REVIEWED" }
    ] } },
  };
  const fields = {
    id:true, orderNumber:true, customerName:true, total:true, status:true,
    astraSale:{select:{channel:true,conversationId:true,confirmedAt:true,attribution:true}},
    reviews:{where:managed,select:{id:true,createdAt:true},take:1},
  } satisfies Prisma.OrderSelect;
  return db.$transaction(async tx => {
    const sum = async (where:Prisma.OrderWhereInput) => {
      const row = await tx.order.aggregate({where,_count:true,_sum:{total:true}});
      return {count:row._count,amount:Number(row._sum.total ?? 0)};
    };
    const totals = {sold:await sum(shipped), astra:await sum(bot), unverified:await sum(managedUnpaid)};
    const automatic = await sum({AND:[bot,{astraSale:{is:{attribution:"ASTRA_ONLY"}}}]});
    const pageSize = 25;
    const pages = Math.max(1,Math.ceil(totals[view].count / pageSize));
    const page = Math.min(pages,Number.isSafeInteger(requested) ? Math.max(1,requested) : 1);
    const paging = {skip:(page-1)*pageSize,take:pageSize};
    const rows = view === "astra"
      ? await tx.order.findMany({where:bot,select:fields,...paging,
          orderBy:[{astraSale:{confirmedAt:"desc"}},{id:"desc"}]})
      : (await tx.orderReview.findMany({
          where:{...(view==="sold"?monthMark:managed), order:{is:view==="sold"?eligible:managedUnpaid}},
          select:{order:{select:fields}},orderBy:[{createdAt:"desc"},{id:"desc"}],...paging,
        })).map(row=>row.order);
    return {period,totals,automatic,rows,page,pages};
  },{isolationLevel:"RepeatableRead"});
}
