import { prisma } from "@/lib/prisma";
import type { OrderStatus, Prisma } from "@prisma/client";
import { reviewQueue } from "./astra-payment-review";
import { managedAction, managedUnpaid } from "./managed-orders";
import { realOrders } from "./order-scope";
import {paymentEvidence,type MethodKey} from "./payment-evidence";

export async function getAdminOrders(input: { expandReview?: boolean; page?: number; status: OrderStatus | "all" | "REVIEW"; proof?: "with" | "without";method?:MethodKey }) {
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
    const awaiting = input.status==="REVIEW" ? await tx.order.count({where:managedUnpaid}) : 0;
    const byMethod:Partial<Record<MethodKey,number>>={};
    const unassigned=input.status==="REVIEW"?await tx.astraProof.count({
      where:{orderId:null,receivedAt:{gte:new Date(Date.now()-30*86400000)}}
    }):0;
    const selected:string[]=[];
    if(input.status==="REVIEW"){
      const queue=await tx.order.findMany({where,select:{id:true,astraSale:{select:{
        reportedMethod:true,proofs:{select:{detectedMethod:true}}
      }}}});
      for(const row of queue){
        if(!row.astraSale)continue;
        const {key}=paymentEvidence(row.astraSale);
        byMethod[key]=(byMethod[key]??0)+1;
        if(key===input.method)selected.push(row.id);
      }
    }
    const narrowed=input.status==="REVIEW"&&!!input.method;
    const totalResults = narrowed?selected.length:input.status === "REVIEW" && input.proof
      ? input.proof === "with" ? stats.withProof : stats.REVIEW - stats.withProof
      : stats[input.status];
    const totalPages = Math.max(1, Math.ceil(totalResults / pageSize));
    const requested = input.page ?? 1;
    const page = Number.isSafeInteger(requested) ? Math.min(totalPages, Math.max(1, requested)) : 1;
    // Read one continuous prefix in the same snapshot as the counters.
    // Refreshing it also handles new notices or settlements between scrolls.
    const expand = input.status === "REVIEW" && input.expandReview;
    const orders = await tx.order.findMany({
      where:narrowed?{AND:[where,{id:{in:selected}}]}:where,
      orderBy: input.status === "REVIEW" ? [{ astraSale: { paymentReportedAt: "desc" } }, { id: "desc" }]
        : [{ createdAt: "desc" }, { id: "desc" }],
      skip: expand ? 0 : (page - 1) * pageSize,
      take: expand ? page * pageSize : pageSize,
      include: {
        reviews: { where:{action:managedAction}, select:{id:true}, take:1 },
        items: { select: { quantity: true } },
        astraSale: { select: { conversationId: true, channel: true, paymentReportedAt: true, reportedMethod: true,
          proofs: { orderBy: { receivedAt: "desc" }, select: {
            id: true, conversationId: true, channel: true, messageId: true, attachmentId: true, kind: true,detectedMethod:true,
          } },
        } },
      },
    });

    return {
      orders: orders.map(o => ({ ...o, itemCount: o.items.reduce((sum, i) => sum + i.quantity, 0) })),
      totalResults, totalPages, page, pageSize, stats,byMethod,unassigned,awaiting,
    };
  }, { isolationLevel: "RepeatableRead" });
}
