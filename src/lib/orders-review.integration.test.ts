import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { getAdminOrders } from "./orders-service";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && db.hostname === "127.0.0.1" &&
  db.searchParams.get("schema") === "astra_sales_orders_review";

test("Abonos por verificar ordena por fecha de aviso y conserva el listado al bajar", { skip: !isolated }, async t => {
  const base = randomUUID();
  const id = (i: number) => base + String(i).padStart(2,"0");
  const at = (i: number) => new Date(Date.UTC(2026,11,22,0,i));
  const add = async (i: number) => {
    const ref = id(i);
    await prisma.order.create({data: {
      id:ref, customerName:"Prueba", customerPhone:"", total:10, createdAt:at(50-i),
      astraSale:{create:{
        conversationId:ref,receiptId:ref,shippingCents:0,webOffer:false,hadAgent:false,
        paymentReportedAt:at(Math.floor(i/2)),reportedMethod:i%2 ? "Yape" : "Plin",
        proofs:i%3 ? undefined : {create:{id:ref,channel:"WEB",conversationId:ref,
          messageId:ref,attachmentId:ref,kind:"IMAGE",receivedAt:at(i)}}
      }}
    }});
  };
  t.after(async()=>{
    await prisma.astraProof.deleteMany({where:{id:{startsWith:base}}});
    await prisma.order.deleteMany({where:{id:{startsWith:base}}});
  });
  const rows = (d: Awaited<ReturnType<typeof getAdminOrders>>) => d.orders.map(o=>o.id);
  const input = {status:"REVIEW",expandReview:true} as const;
  for(let i=1;i<=27;i++) await add(i);
  const recent=Array.from({length:27},(_,i)=>27-i);
  const first=await getAdminOrders(input);
  assert.equal(first.totalResults,27);
  assert.deepEqual(rows(first),recent.slice(0,10).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,page:2})),recent.slice(0,20).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,page:3})),recent.map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,method:"yape",page:2})),recent.filter(i=>i%2).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,proof:"with"})),recent.filter(i=>!(i%3)).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,proof:"without",method:"plin"})),
    recent.filter(i=>i%3 && !(i%2)).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,status:"all",page:2})),recent.slice().reverse().slice(10,20).map(id));
  await prisma.order.update({where:{id:id(25)},data:{status:"PAID"}});
  await add(28);
  assert.deepEqual(rows(await getAdminOrders({...input,page:2})),[28,...recent.filter(i=>i!==25)].slice(0,20).map(id));
});
