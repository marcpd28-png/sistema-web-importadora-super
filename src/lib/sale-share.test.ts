import assert from "node:assert/strict";
import test from "node:test";
import { saleFile, saleText, salesWhatsAppLink } from "./sale-share";
import { confirmedSales, readConfirmedSale } from "./confirmed-sale";
import { operationKey } from "./astra-settlement";
import { receiptKey } from "./astra-collection";
import type { PrismaClient } from "@prisma/client";

const at = new Date("2026-12-20T22:36Z");
function fixture(assignedUserId = "one", reviewer = "one") {
  const proof = {
    id: "", kind:"IMAGE", channel:"WEB", conversationId:"chat",
    messageId:"shop:photo-" + "1".repeat(64) + ":0", attachmentId:"",
    receiptDetails: { operation:"ABC1234", bank:null, date:null, time:null, store:true, amountCents:4800 },
  };
  proof.id = receiptKey("WEB", "chat", proof.messageId, proof.attachmentId);
  const tx = {
    astraSale: { findFirst: async()=>({
      channel:"WEB", conversationId:"chat", confirmedAt:at, settlementKey:operationKey("ABC1234"),
      order: { orderNumber:"P100", paymentMethod:"YAPE", total:48, customerName:"Ana & Úrsula", customerPhone:"900000000",
        deliveryType:"PICKUP", reviews:[{actorId:reviewer,note:"Abono verificado en YAPE · Operación ABC1234"}] },
      proofs:[proof],
    }) },
    conversation: { findFirst:async()=>({assignedUserId,status:"ATENDIENDO",botEnabled:false}) },
    chatMessage: {findFirst:async()=>({})},
    astraProof: {findFirst:async()=>proof},
    quote: {findUnique:async()=>({id:"web-order-example",quoteNumber:"COTW-DEMO",erpExternalId:"demo"})},
  };
  return { $transaction: (fn: (arg:typeof tx)=>unknown)=>fn(tx) } as unknown as PrismaClient;
}

test("Solo se toman ventas reales confirmadas, con operación registrada",()=>{
  const where = confirmedSales(at);
  assert.deepEqual(where.settlementKey,{not:null});
  assert.deepEqual(where.confirmedAt,{lte:at});
  assert.equal(where.order?.is?.isTest,false);
  assert.deepEqual(where.order?.is?.status,{in:["PAID","SHIPPED","DELIVERED"]});
});
test("La asesora debe haber confirmado el pago y seguir atendiendo el chat",async()=>{
  assert.equal(await readConfirmedSale("example",at,"one",fixture("two")),null);
  assert.equal(await readConfirmedSale("example",at,"one",fixture("one","two")),null);
  assert.equal(await readConfirmedSale("example",at,"",fixture()),null);
  const own=await readConfirmedSale("example",at,"one",fixture());
  assert.equal(own?.files.length,2);
  assert.equal(own?.number,"P100");
});
test("El administrador puede reabrir una venta y el enlace nunca escoge al cliente",async()=>{
  const packet=await readConfirmedSale("example",at,null,fixture("two","one"));
  assert.ok(packet);
  const text=saleText(packet,"https://example.test");
  const link=new URL(salesWhatsAppLink(text));
  assert.equal(link.origin,"https://wa.me");
  assert.equal(link.pathname,"/");
  assert.deepEqual([...link.searchParams.keys()],["text"]);
  assert.equal(link.searchParams.get("text"),text);
  for(const field of ["Ana & Úrsula","900000000","Recojo en tienda","ABC1234","48.00","COTW-DEMO","/api/admin/quotes/","/api/admin/messages/"])
    assert.ok(text.includes(field));
  assert.throws(()=>saleText({...packet,files:[{...packet.files[0],path:"//external.test/private"}]},"https://example.test"));
});
test("Los adjuntos se comparten con su tipo de archivo y no admiten HTML de una sesión vencida",async t=>{
  const item={kind:"IMAGE",name:"Comprobante",path:"/api/admin/messages/test/media"};
  let mime="image/jpeg";
  t.mock.method(globalThis,"fetch",async()=>new Response("data",{headers:{"Content-Type":mime}}));
  const signal=new AbortController().signal;
  assert.equal((await saleFile(item,signal)).name,"Comprobante.jpg");
  mime="text/html";
  await assert.rejects(saleFile(item,signal));
});
