import assert from "node:assert/strict";
import test from "node:test";
import { saleFile, saleText, salesWhatsAppLink } from "./sale-share";
import { confirmedSales, readConfirmedSale } from "./confirmed-sale";
import { operationKey } from "./astra-settlement";
import { receiptKey } from "./astra-collection";
import type { PrismaClient } from "@prisma/client";

const at = new Date("2026-12-20T22:36Z");
function fixture(assignedUserId = "one", reviewer = "one", options: {
  order?: Record<string, unknown>; handoff?: Record<string, unknown>; receipt?: unknown; shippingCents?: number;
} = {}) {
  const proof = {
    id: "", kind:"IMAGE", channel:"WEB", conversationId:"chat",
    messageId:"shop:photo-" + "1".repeat(64) + ":0", attachmentId:"",
    receiptDetails: { operation:"ABC1234", bank:null, date:null, time:null, store:true, amountCents:4800 },
  };
  proof.id = receiptKey("WEB", "chat", proof.messageId, proof.attachmentId);
  const tx = {
    astraSale: { findFirst: async()=>({
      channel:"WEB", conversationId:"chat", confirmedAt:at, settlementKey:operationKey("ABC1234"),
      receiptId:"original", shippingCents:options.shippingCents ?? 0, handoff:options.handoff,
      order: { orderNumber:"P100", paymentMethod:"YAPE", total:48, customerName:"Ana & Úrsula", customerPhone:"900000000",
        deliveryType:"PICKUP", reviews:[{actorId:reviewer,note:"Abono verificado en YAPE · Operación ABC1234"}], ...options.order },
      proofs:[proof],
    }) },
    conversation: { findFirst:async()=>({assignedUserId,status:"ATENDIENDO",botEnabled:false}) },
    chatMessage: {findFirst:async({where}:{where:{id:string}})=>where.id==="original" ? {
      metadata:{ webOrder:options.receipt },
      conversation:{webInboxPhone:"+51900000001", contact:{name:"Cliente demo · WEB-1234567890",phone:"+51900000001"}},
    } : {}},
    astraProof: {findFirst:async()=>proof},
    quote: {findUnique:async()=>({id:"web-order-example",quoteNumber:"COTW-DEMO",erpExternalId:"demo"})},
  };
  return { $transaction: (fn: (arg:typeof tx)=>unknown)=>fn(tx) } as unknown as PrismaClient;
}

test("Recupera la entrega del pedido original y distingue al destinatario del contacto web", async()=>{
  const receipt = { number:"P100", currency:"S/", delivery:"delivery", note:"Llamar antes de salir", shippingPending:false,
    dispatchDay:"lunes 21", subtotalCents:3800, shippingCents:1000, totalCents:4800,
    lima:{recipient:"Ana & Úrsula", phone:"900000000", district:"San Miguel", address:"Av. Prueba 12", reference:"Puerta azul"},
    items:[{code:"N907", name:"Prueba", quantity:2, priceCents:1900, mode:"unit", unitsPerBox:null, wholesale:false, lineCents:3800}] };
  const order = {deliveryType:"DELIVERY",customerEmail:"per_sona@example.test",customerDocumentType:"DNI",
    customerDocumentNumber:"01234567",items:receipt.items,adminNotes:"Privado"};
  const get = (number:string,address?:string)=>readConfirmedSale("example",at,null,fixture("one","one",{
    receipt:{...receipt,number},order:{...order,customerAddress:address},shippingCents:1000,
  }));
  const packet = await get("P100");
  assert.ok(packet);
  for (const field of ["Destinatario · Ana & Úrsula", "Contacto del chat · Cliente demo · +51900000001",
    "Av. Prueba 12 · San Miguel · Ref. Puerta azul", "Llamar antes de salir", "Salida prevista · lunes 21",
    "Envío incluido · S/ 10.00", "S/ 48.00", "DNI · 01234567", "per_sona@example.test", "2 × N907", "ABC1234"])
    assert.ok(packet.text.includes(field),field);
  assert.doesNotMatch(packet.text, /Privado|WEB-123/);
  assert.equal(packet.files.length,2);
  assert.equal(packet.addressWarning,"");
  const edited = await get("P100","Av. Corregida 8");
  assert.match(edited!.text,/Av. Corregida 8/);
  assert.doesNotMatch(edited!.text,/Puerta azul/);
  const mismatch = await get("P101");
  assert.match(mismatch!.addressWarning,/Confirmar dirección/);
  assert.doesNotMatch(mismatch!.text,/Puerta azul|Llamar antes|Cliente demo/);
});

test("Distingue traslado a Shalom, recojo y flete cotizado tras el pago",async()=>{
  const agency = await readConfirmedSale("example",at,null,fixture("one","one",{
    order:{deliveryType:"DELIVERY",customerAddress:"Shalom · Agencia centro · Cusco · Flete al recoger"}, shippingCents:500,
  }));
  assert.match(agency!.text,/Agencia centro · Cusco · Flete al recoger/);
  assert.match(agency!.text,/Traslado a Shalom incluido · S\/ 5.00/);
  const change = await readConfirmedSale("example",at,null,fixture("one","one",{
    order:{customerAddress:"Recojo por motorizado del cliente · Av. Abancay 752"},
    handoff:{kind:"pickup_shipping",closedAt:at,destination:"Tacna",shippingCents:1500},
  }));
  assert.match(change!.text,/Cambio a envío · Tacna/);
  assert.match(change!.text,/Flete aparte · S\/ 15.00/);
  assert.match(change!.text,/Confirmar dirección/);
  assert.doesNotMatch(change!.text,/Abancay|63.00/);
});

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
