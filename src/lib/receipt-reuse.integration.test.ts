import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { saveReceiptEvidence } from "./astra-receipt-ocr";
import { receiptNotice } from "./astra-receipt-balance";
import { extractReceipt, fieldsSchema } from "./receipt-fields";
import { operationKey } from "./astra-settlement";

const url=new URL(process.env.DATABASE_URL || "http://invalid");
const local=process.env.WEB_CHAT_TEST==="1" && url.hostname==="127.0.0.1" && url.searchParams.get("schema")==="astra_receipt_guard";
test("Reutilización entre pedidos concurrentes, archivos recortados, referencias antiguas, avisos y reenvíos",{skip:!local},async t=>{
  const base=randomUUID();
  t.after(async()=>{
    await prisma.astraProof.deleteMany({where:{id:{startsWith:base}}});
    await prisma.order.deleteMany({where:{id:{startsWith:base}}});
    await prisma.$disconnect();
  });
  async function attach(i:number,order=i){
    const id=base+i,orderId=base+order;
    if(i===order) await prisma.order.create({data:{id:orderId,orderNumber:"P"+(123000+i),total:20,customerName:"Prueba",customerPhone:"",
      astraSale:{create:{channel:"WEB",conversationId:orderId,shippingCents:0,webOffer:false,hadAgent:false,receiptId:id}}}});
    return prisma.astraProof.create({data:{id,orderId,conversationId:orderId,channel:"WEB",messageId:id,attachmentId:"",kind:"SCAN_IMAGE",receivedAt:new Date()}});
  }
  const read=(op:string,file:string,crop:string)=>({...extractReceipt("Yapeaste S/ 12.00 Operación "+op)!,keys:{fileKey:file,cropKey:crop}});
  const a=await attach(1),b=await attach(2);
  const get=async(id:string)=>fieldsSchema.parse((await prisma.astraProof.findUniqueOrThrow({where:{id}})).receiptDetails);
  const results=await Promise.all([a,b].map(f=>saveReceiptEvidence(f,read("00012345","same","view"))));
  assert.equal(results.filter(Boolean).length,1);
  const first=results[0]?a:b,second=results[0]?b:a;
  assert.equal((await get(second.id)).warning,"copied");
  assert.equal(await receiptNotice(second.orderId!,"WEB",second.conversationId),undefined);
  const same=await attach(3,first===a?1:2);
  await saveReceiptEvidence(same,read("00012345","again","view"));
  assert.equal((await get(same.id)).warning,undefined);
  assert.equal((await receiptNotice(first.orderId!,"WEB",first.conversationId))?.partial,true);
  const crop=await attach(4);
  await saveReceiptEvidence(crop,read("00012346","new","view"));
  assert.equal((await get(crop.id)).warning,"similar");
  const reuse=await attach(5);
  await saveReceiptEvidence(reuse,read("00012345","diff","diff"));
  assert.equal((await get(reuse.id)).warning,"reused");
  await prisma.astraSale.update({where:{orderId:first.orderId!},data:{settlementKey:operationKey("00098765")}});
  const settled=await attach(6);
  await saveReceiptEvidence(settled,read("00098765","other","other"));
  assert.equal((await get(settled.id)).warning,"reused");
  const wrong=await attach(7);
  const scan=read("12345999","wrong","wrong");
  scan.details.warning="beneficiary";
  await saveReceiptEvidence(wrong,scan);
  assert.equal((await get(wrong.id)).warning,"beneficiary");
  assert.equal(await receiptNotice(wrong.orderId!,"WEB",wrong.conversationId),undefined);
  assert.equal(await prisma.order.count({where:{id:{startsWith:base},status:{not:"PENDING"}}}),0);
});
