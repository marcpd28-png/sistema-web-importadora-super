import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { startMeter, meteredTurn } from "./astra-usage-worker";
import { oncePerTurn, usageFetch, usageJson } from "./astra-usage";
import { usageLines, usageReport } from "./astra-usage-report";

const url=new URL(process.env.DATABASE_URL||"https://invalid");
test("Costos de chats concurrentes, reintentos y atribución de pagos",{
  skip:url.hostname!=="127.0.0.1" || url.searchParams.get("schema")!=="astra_cost_test"
},async()=>{
  startMeter();
  const chat={channel:"WEB",conversationId:randomUUID(),messageId:randomUUID()};
  const reply=()=>usageJson(Response.json({id:chat.messageId,usage:{input_tokens:1000,output_tokens:50}}),"reply","gpt-6.3-astra");
  await Promise.all([
    meteredTurn(chat,reply),meteredTurn(chat,reply),
    meteredTurn({...chat,conversationId:randomUUID()},async()=>{}),
    meteredTurn({...chat,channel:"WHATSAPP"},()=>usageJson(Response.json({usage:{prompt_tokens:20}}),"embedding","text-embedding-3-small"))
  ]);
  await usageJson(Response.json({usage:{prompt_tokens:100}}),"index","text-embedding-3-small");
  for(const key of ["ASTRA_ONLY","ASSISTED","DIRECT","CANCELED","TEST","PENDING"]){
    await prisma.order.create({data:{customerName:"Prueba",customerPhone:"000000000",total:75,
      status:key==="CANCELED"?"CANCELED":key==="PENDING"?"PENDING":"PAID",isTest:key==="TEST",
      astraSale:{create:{channel:"WEB",conversationId:chat.conversationId,receiptId:randomUUID(),shippingCents:0,
        webOffer:true,hadAgent:key==="ASSISTED",confirmedAt:new Date(),settlementKey:randomUUID(),
        attribution:["ASSISTED","DIRECT"].includes(key)?key:"ASTRA_ONLY",paymentSource:"BANK"}}}});
  }
  const now=new Date(Date.now()+60000);
  const report=await usageReport(7,"",1,now);
  assert.equal(report.chats,3);
  assert.equal(report.paid,1);
  assert.equal(report.assisted,1);
  assert.equal(report.indexCost,0.000002);
  const web=await usageReport(7,"WEB",1,now);
  assert.equal(web.chats,2);
  assert.equal(web.cost,0.01);
  assert.equal(web.details[0].turns,1);
  assert.equal(web.details[1].cost,0);
  assert.equal(web.indexCost,0);
  assert.equal(web.models.length,1);
  assert.equal(web.details[0].paid,1);
  const lines=await usageLines(7,"WEB",chat.conversationId,1,now);
  assert.equal(lines.calls,1);
  assert.equal(lines.rows[0].turnCalls,1);
  assert.equal(lines.rows[0].cost,web.cost);
  assert.equal(lines.rows[0].operation,"reply");
  assert.equal(lines.rows[0].httpStatus,200);
  let attempts=0;
  const fetcher=usageFetch(async()=>{attempts++;return new Response(null,{status:429});},"catalog_matches","gpt-6.3-astra");
  const lookup=()=>oncePerTurn("same",()=>fetcher("https://example.invalid"));
  await meteredTurn(chat,()=>Promise.all([lookup(),lookup()]));
  await meteredTurn({...chat,conversationId:"isolated"},lookup);
  assert.equal(attempts,2);
  const after=await usageLines(7,"WEB",chat.conversationId,1,new Date(Date.now()+60000));
  assert.equal(after.calls,2);
  assert.equal(after.pending,1);
  assert.equal(after.rows[0].turnKey,lines.rows[0].turnKey);
  assert.equal(after.rows[0].turnCalls,2);
  assert.equal(after.rows.find(r=>r.httpStatus===429)?.cost,null);
});
