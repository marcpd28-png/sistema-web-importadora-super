import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { receiptBalance, receiptBreakdown } from "./payment-balance";
import { getAdminOrders } from "./orders-service";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && db.hostname === "127.0.0.1" &&
  db.searchParams.get("schema") === "astra_sales_orders_review";

test("Abonos por verificar ordena por último aviso o adjunto y conserva el listado al bajar", { skip: !isolated }, async t => {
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
          messageId:ref,attachmentId:ref,kind:"IMAGE",receivedAt:at(Math.floor(i/2)),
          receiptDetails:{amountCents:750,operation:"123456",bank:null,date:null,time:null,store:true}}}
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
  const latest = first.orders[0];
  assert.equal(receiptBalance(Math.round(Number(latest.total)*100),latest.astraSale!.proofs)?.differenceCents,250);
  await prisma.astraProof.create({data:{
    id:base+"extra", orderId:latest.id, conversationId:latest.id, channel:"WEB",
    messageId:base+"second", attachmentId:"", kind:"IMAGE", receivedAt:at(28), detectedMethod:"Yape",
    receiptDetails:{amountCents:250,operation:"654321",bank:null,date:null,time:null,store:true}
  }});
  const updated = (await getAdminOrders(input)).orders[0];
  const details = receiptBreakdown(1000,updated.astraSale!.proofs);
  assert.deepEqual(details.entries.map(e=>e.amountCents),[750,250]);
  assert.equal(details.balance?.differenceCents,0);
  assert.equal(updated.status,"PENDING");
  assert.deepEqual(rows(first),recent.slice(0,25).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,page:2})),recent.map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,method:"yape",page:2})),[id(27)]);
  assert.deepEqual(rows(await getAdminOrders({...input,proof:"with"})),recent.filter(i=>!(i%3)).map(id));
  assert.deepEqual(rows(await getAdminOrders({...input,proof:"without",method:"plin"})),
    []);
  assert.deepEqual(rows(await getAdminOrders({...input,status:"all",page:2})),recent.slice().reverse().slice(10,20).map(id));
  await prisma.order.update({where:{id:id(25)},data:{status:"PAID"}});
  await add(28);
  assert.deepEqual(rows(await getAdminOrders({...input,page:2})),[27,28,...recent.filter(i=>i!==25 && i!==27)].map(id));
  await prisma.astraProof.update({where:{id:id(3)},data:{receivedAt:at(55)}});
  assert.equal((await getAdminOrders(input)).orders[0].id,id(3));
  assert.equal((await getAdminOrders({...input,query:"prueba"})).totalResults,27);
  assert.equal((await getAdminOrders({...input,query:"sin coincidencias"})).totalResults,0);
});

test("Una foto ordinaria no es un aviso de pago ni un comprobante", {skip: !isolated}, async t => {
  const {collectProof} = await import("./astra-collection");
  const key = randomUUID();
  await prisma.order.create({data:{id:key,customerName:"Prueba",customerPhone:"",total:12,
    astraSale:{create:{conversationId:key,receiptId:key,shippingCents:0,webOffer:false,hadAgent:false}}}});
  t.after(async () => {
    await prisma.astraProof.deleteMany({where:{conversationId:key}});
    await prisma.order.delete({where:{id:key}});
  });
  const incoming = {channel:"WEB" as const,conversationId:key,messageId:key,text:"Imagen",
    receivedAt:new Date(Date.now()+1000),files:[{attachmentId:"",kind:"IMAGE" as const}]};
  await prisma.$transaction(tx=>collectProof(tx,incoming));
  assert.equal((await getAdminOrders({status:"REVIEW"})).totalResults,0);
  const sale = await prisma.astraSale.findUniqueOrThrow({where:{orderId:key}});
  assert.equal(sale.paymentReportedAt,null);
  await prisma.$transaction(tx=>collectProof(tx,{...incoming,text:"Ya pagué por Yape",files:[],messageId:key+"2"}));
  assert.equal((await getAdminOrders({status:"REVIEW",method:"yape"})).totalResults,0);
  const notice = await getAdminOrders({status:"REVIEW",method:"unknown",proof:"without"});
  assert.equal(notice.totalResults,1);
  assert.equal(notice.orders[0].astraSale?.proofs.length,0);
  const explicit = {...incoming,messageId:key+"3",text:"Ya pagué por Yape"};
  await prisma.$transaction(tx=>collectProof(tx,explicit));
  const { saveReceiptEvidence } = await import("./astra-receipt-ocr");
  const { extractReceipt } = await import("./receipt-fields");
  const file = await prisma.astraProof.findFirstOrThrow({where:{messageId:explicit.messageId}});
  await saveReceiptEvidence(file,extractReceipt("Catálogo · Pago con Yape S/ 12.00 Operación 00123456"));
  assert.equal((await getAdminOrders({status:"REVIEW",method:"yape"})).totalResults,0);
  assert.equal((await getAdminOrders({status:"REVIEW",method:"unknown",proof:"with"})).totalResults,1);
  assert.equal((await prisma.order.findUniqueOrThrow({where:{id:key}})).status,"PENDING");
});

test("Los archivos sin pedido incluyen los antiguos y se paginan sin duplicar ni sumar abonos", {skip: !isolated}, async t => {
  const { salesReport } = await import("./astra-sales-report");
  const key = randomUUID();
  t.after(async () => { await prisma.astraProof.deleteMany({where:{conversationId:key}}); });
  await prisma.astraProof.createMany({data:Array.from({length:28},(_,i)=>({
    id:key+i, channel:"WEB", conversationId:key, messageId:key+i, attachmentId:key+i, kind:"IMAGE",
    receivedAt:new Date(Date.now()-60*86400000),
  }))});
  const inbox = await getAdminOrders({status:"REVIEW"});
  assert.equal(inbox.totalResults,0);
  assert.equal(inbox.unassigned,28);
  assert.equal((await getAdminOrders({status:"REVIEW", advisorId:key})).unassigned,0);
  const first = await salesReport(prisma,"todas",1);
  const last = await salesReport(prisma,"todas",1,"",new Date(),"",2);
  assert.equal(first.fileCount,28);
  assert.equal(last.unattached.length,3);
  assert.equal(new Set([...first.unattached,...last.unattached].map(file=>file.id)).size,28);
  assert.equal((await salesReport(prisma,"30",1)).fileCount,0);
});

test("Abonos respeta la asignación y permite archivar y restaurar sin alterar el pago", { skip: !isolated }, async t => {
  const { changePaymentQueue, PaymentQueueError } = await import("./incomplete-payments");
  const { collectProof } = await import("./astra-collection");
  const { setManaged, ManagementError } = await import("./managed-orders");
  const { getConversations, getConversationsSchema } = await import("./messages-service");
  const key = randomUUID();
  const actor = { role: "ASESOR", userId: key };
  const other = { role: "ASESOR", userId: key + "-other" };
  const admin = { role: "ADMIN", userId: key + "-admin" };
  const chat = "web_" + key;
  const scope = { status: "REVIEW", advisorId: key } as const;
  t.after(async () => {
    await prisma.astraProof.deleteMany({ where: { conversationId: chat } });
    await prisma.order.deleteMany({ where: { id: { startsWith: key } } });
    await prisma.chatContact.deleteMany({ where: { id: key } });
    await prisma.user.deleteMany({ where: { id: { startsWith: key } } });
  });
  await prisma.user.createMany({ data: [actor, other].map(a => ({
    id: a.userId, name: "Demo", email: a.userId + "@example.test", role: "ASESOR", passwordHash: "test",
  })) });
  await prisma.chatContact.create({ data: { id: key, name: "Prueba", conversations: { create: [
    { id: chat, channel: "WEB", assignedUserId: key, botEnabled: false, status: "ATENDIENDO" },
    { id: chat + "2", channel: "WEB", assignedUserId: other.userId },
    { id: chat + "3", channel: "WEB", status: "REQUIERE_ASESOR" },
  ] } } });
  const linked = getConversationsSchema.parse({ channel: "WEB", openConversationId: chat });
  assert.equal((await getConversations(linked, {advisorId:key})).openConversation?.id, chat);
  assert.equal((await getConversations(linked, {advisorId:other.userId})).openConversation, undefined);
  for (const suffix of ["", "2", "3"]) {
    await prisma.order.create({ data: { id: key + suffix, customerName: "Demo", customerPhone: "", total: 16,
      astraSale: { create: { channel: "WEB", conversationId: chat + suffix, receiptId: key + suffix,
        shippingCents: 0, webOffer: true, hadAgent: false, paymentReportedAt: new Date() } } } });
  }
  const archive = { action: "archive", orderId: key, proofCount: 0, reason: "Sin archivo" };
  assert.equal((await getAdminOrders(scope)).stats.REVIEW, 2);
  assert.equal((await getAdminOrders({...scope,management:"managed"})).totalResults, 2);
  await assert.rejects(getAdminOrders({ ...scope, status: "all" }));
  await assert.rejects(changePaymentQueue(prisma, other, archive), PaymentQueueError);
  await assert.rejects(changePaymentQueue(prisma, actor, { ...archive, orderId:key+"3" }), PaymentQueueError);
  await assert.rejects(changePaymentQueue(prisma, actor, { ...archive, reason: "Otro" }), PaymentQueueError);
  const attempts = await Promise.allSettled([1,2].map(() => changePaymentQueue(prisma, actor, archive)));
  assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
  const saved = await getAdminOrders({ ...scope, incomplete: true });
  assert.equal(saved.stats.REVIEW, 1);
  assert.equal(saved.totalResults, 1);
  assert.equal(saved.orders[0].reviews[0].note, "Sin archivo");
  assert.equal(saved.orders[0].status, "PENDING");
  assert.equal((await getAdminOrders({ ...scope, advisorId: other.userId })).incomplete, 0);
  await assert.rejects(setManaged(prisma, admin.userId, key, null), ManagementError);
  const restore = { action: "restore", orderId: key, reviewId: saved.orders[0].reviews[0].id };
  await changePaymentQueue(prisma, actor, restore);
  assert.equal((await getAdminOrders(scope)).stats.REVIEW, 2);
  await changePaymentQueue(prisma, admin, { ...archive, reason: "No pagó" });
  await assert.rejects(changePaymentQueue(prisma, actor, restore), PaymentQueueError);
  const incoming = { channel: "WEB" as const, conversationId: chat, messageId: key, text: "Imagen",
    receivedAt: new Date(Date.now() + 1000), files: [{ attachmentId: key, kind: "IMAGE" as const }] };
  await prisma.$transaction(tx => collectProof(tx, incoming));
  assert.equal((await getAdminOrders(scope)).incomplete, 1);
  const {saveReceiptEvidence} = await import("./astra-receipt-ocr");
  const {extractReceipt} = await import("./receipt-fields");
  const file = await prisma.astraProof.findFirstOrThrow({where:{orderId:key}});
  await saveReceiptEvidence(file,extractReceipt("Foto de producto"));
  assert.equal((await getAdminOrders(scope)).incomplete, 1);
  await saveReceiptEvidence(file,extractReceipt("Yapeaste S/ 10.00 Operación 01234567"));
  assert.equal((await getAdminOrders(scope)).incomplete, 0);
  await assert.rejects(changePaymentQueue(prisma, actor, archive), PaymentQueueError);
  await changePaymentQueue(prisma, actor, { ...archive, proofCount:1, reason: "Imagen equivocada" });
  await prisma.$transaction(tx => collectProof(tx, incoming));
  assert.equal((await getAdminOrders(scope)).incomplete, 1);
  assert.equal(await prisma.astraProof.count({where:{orderId:key}}),1);
});
