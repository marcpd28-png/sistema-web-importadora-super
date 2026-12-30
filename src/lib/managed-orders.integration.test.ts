import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { getAdminOrders } from "./orders-service";
import { salesMonth, setManaged, soldReport, ManagementError } from "./managed-orders";
import { ordersHref, parseOrdersFilter } from "../app/admin/orders/filters";

test("Mes comercial de Lima y enlaces de vuelta al apartado de ventas", () => {
  const at = new Date("2027-01-01T04:59:59.999Z");
  assert.equal(salesMonth(undefined,at).month,"2026-12");
  assert.equal(salesMonth("2025-13",at).month,"2026-12");
  assert.equal(salesMonth("2027-01",at).month,"2026-12");
  assert.equal(salesMonth(undefined,new Date(+at+1)).month,"2027-01");
  const filter = {status:"REVIEW",view:"astra",month:"2026-12",page:2} as const;
  const href = new URL(ordersHref(filter,"id"),"https://example.test");
  assert.deepEqual(parseOrdersFilter(Object.fromEntries(href.searchParams)),filter);
});

const url = new URL(process.env.DATABASE_URL || "http://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && url.hostname === "127.0.0.1" &&
  url.searchParams.get("schema")==="astra_sales_managed_orders";

test("Gestionado, doble clic, reversión, pagos pendientes y ventas atribuidas por mes", {skip: !isolated}, async t=>{
  const prefix = randomUUID();
  const actor = randomUUID();
  const id = (key:string) => prefix+key;
  const mark = (key:string,undoId:string|null=null) => setManaged(prisma,actor,id(key),undoId);
  const add = (key:string,attribution?:string,time="2026-12-02T05:00:00Z",isTest=false) =>
    prisma.order.create({data:{
      id:id(key),isTest,customerName:"Prueba",customerPhone:"",total:"25.10",status:attribution?"PAID":"PENDING",
      astraSale:{create:{conversationId:id(key),receiptId:id(key),webOffer:true,hadAgent:attribution==="ASSISTED",
        shippingCents:0,paymentReportedAt:new Date(time),confirmedAt:attribution?new Date(time):null,
        settlementKey:attribution?id(key):null,attribution,paymentSource:attribution==="ASTRA_ONLY"?"BANK":"STAFF"}}
    }});
  t.after(async()=>{await prisma.order.deleteMany({where:{id:{startsWith:prefix}}});});
  const inbox = () => getAdminOrders({status:"REVIEW",expandReview:true});
  const now = new Date("2027-02-05T12:00:00Z");
  const dec = () => soldReport(prisma,"astra","2026-12",1,now);
  await add("pending");
  await add("fake",undefined,undefined,true);
  await assert.rejects(mark("fake"),ManagementError);
  await assert.rejects(mark("invalid"),ManagementError);
  assert.equal((await inbox()).totalResults,1);
  await Promise.all([mark("pending"),mark("pending")]);
  const queue=await inbox();
  assert.equal(queue.totalResults,1);
  assert.equal(queue.stats.REVIEW,1);
  assert.equal(queue.orders[0].id,id("pending"));
  assert.equal((await getAdminOrders({status:"REVIEW",management:"active"})).totalResults,0);
  assert.equal((await getAdminOrders({status:"REVIEW",management:"managed"})).totalResults,1);
  assert.equal(queue.awaiting,1);
  const row=await prisma.order.findUniqueOrThrow({where:{id:id("pending")},include:{reviews:true,astraSale:true}});
  assert.equal(row.status,"PENDING");
  assert.equal(row.astraSale?.confirmedAt,null);
  assert.equal(row.astraSale?.settlementKey,null);
  assert.equal(row.reviews.length,1);
  assert.equal(row.reviews[0].actorId,actor);
  const report=await soldReport(prisma,"sold");
  assert.deepEqual(report.totals.sold,{count:1,amount:25.1});
  assert.equal(report.totals.astra.amount,0);
  assert.equal(report.rows[0].id,row.id);
  assert.equal((await soldReport(prisma,"unverified","2024-02")).rows[0].id,row.id);
  await mark("pending",row.reviews[0].id);
  assert.equal((await inbox()).totalResults,1);
  assert.equal((await soldReport(prisma,"sold")).totals.sold.count,0);
  await mark("pending");
  await assert.rejects(mark("pending",row.reviews[0].id),ManagementError);
  await add("auto","ASTRA_ONLY","2026-12-01T05:00:00Z");
  await add("reviewed","ASTRA_REVIEWED","2027-01-01T04:59:59.999Z");
  await add("next","ASTRA_REVIEWED","2027-01-01T05:00:00Z");
  await add("before","ASTRA_ONLY","2026-12-01T04:59:59.999Z");
  await add("direct","DIRECT");
  await add("human","ASSISTED");
  await add("paid-test","ASTRA_ONLY",undefined,true);
  await mark("auto");
  const sales = await dec();
  assert.equal(sales.totals.astra.amount,50.2);
  assert.equal(sales.automatic.count,1);
  assert.deepEqual(sales.rows.map(r=>r.id),[id("reviewed"),id("auto")]);
  assert.equal((await soldReport(prisma,"astra","2027-01",1,now)).totals.astra.count,1);
  await prisma.order.update({where:{id:id("pending")},data:{status:"PAID",astraSale:{update:{
    confirmedAt:new Date("2026-12-27T20:00:00Z"),settlementKey:id("paid"),attribution:"ASTRA_REVIEWED",paymentSource:"STAFF"
  }}}});
  assert.equal((await inbox()).awaiting,0);
  assert.equal((await dec()).totals.astra.count,3);
  await prisma.order.update({where:{id:id("pending")},data:{status:"CANCELED"}});
  assert.equal((await dec()).totals.astra.count,2);
  assert.equal((await soldReport(prisma,"sold")).totals.sold.count,1);
  await assert.rejects(mark("pending"),ManagementError);
});
