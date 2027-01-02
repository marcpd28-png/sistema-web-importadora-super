import { testWebContact } from "./web-contact.fixture";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { createShopAssistantLog } from "./shop-assistant-log";
import { webChatSale } from "./web-chat-sales";
import { catalogPhotoCode } from "./telegram-product-image";
import { readWebAgents } from "./web-chat";
import { webOrderInput, storedWebOrder, webOrderText } from "./web-order";
import { submitWebOrder, verifyOrder } from "./web-order-service";
import { sheetCaption, webSheetCaption } from "./astra-payment-sheet";
import { reserveChatOrderCode } from "./chat-order-series";

const shalom = { district:"Huánuco", area:"Huánuco", agency:"JR MAYRO", recipient:"Prueba", surnames:"De la Cruz", dni:"01234567", phone:"900000001" };
const line = { code:"QA5820", mode:"unit", priceCents:3900, quantity:3, unitsPerBox:null };
const draft = {
  delivery:"delivery", confirmOrder:true, shalom, sessionId: randomUUID(), requestId: randomUUID(),
  items:[line], totalCents:12700,
};

test("Shalom requiere agencia, destinatario, celular, unidades y confirmación, sin un flete del navegador", () => {
  assert.ok(webOrderInput.safeParse(draft).success);
  assert.ok(webOrderInput.safeParse({...draft,shalom:{district:"Villa María del Triunfo", area:"Lima", agency:"PESQUERO", recipient:"Ana", phone:"900000001"}}).success);
  for (const changes of [
    ...[{dni:undefined},{dni:"1234567"},{dni:"123456789"},{dni:"abcd1234"},{surnames:undefined},
      {surnames:"  "},{surnames:"123"},{recipient:"--"},{phone:"812345678"},{address:"inventada"}]
      .map(fields=>({shalom:{...shalom,...fields}})),
    {delivery:"pickup"}, {confirmOrder:undefined}, {items:[{...line,mode:"box"}]},
    {shalom:{...shalom,phone:"1234"}}, {shalom:{...shalom,recipient:" "}}, {shalom:{...shalom,agency:""}},
    {shalom:{...shalom,amount:2500}}, {shippingCents:500}, {shalomTransfer:false}, {number:"P123"},
  ]) assert.equal(webOrderInput.safeParse({...draft,...changes}).success,false);
});

test("El motorizado propio recoge en tienda y queda identificado en el pedido", () => {
  const request = { ...draft, totalCents: 11700, delivery: "pickup", shalom: undefined, pickupByCourier: true };
  assert.ok(webOrderInput.safeParse(request).success);
  assert.equal(webOrderInput.safeParse({ ...request, delivery: "delivery" }).success, false);
  const raw = { number: "P123", currency: "S/", delivery: "pickup", pickupByCourier: true, note: "",
    items: [{...line, name: "Prueba", wholesale: false, lineCents: 11700}],
    subtotalCents: 11700, shippingCents: 0, totalCents: 11700 };
  const order = storedWebOrder({webOrder: raw});
  assert.ok(order?.pickupByCourier);
  assert.match(webOrderText(order), /motorizado del cliente.*Abancay/);
  assert.match(webSheetCaption(order), /motorizado del cliente/);
  assert.equal(storedWebOrder({webOrder: {...raw, shippingCents: 500}}), undefined);
});

const url = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && url.hostname === "127.0.0.1" &&
  url.searchParams.get("schema") === "web_shalom_test" && process.env.SUPERBOT_LOCAL_SHALOM === "1";

test("Shalom valida el catálogo y la agencia, conserva el resumen del chat y evita duplicados", {skip:!local}, async t => {
  const sessions = [draft.sessionId, randomUUID(), randomUUID()];
  const conversations = sessions.map(id => webIdentity(id,"").conversationId);
  const codes = [line.code,"QA5830"];
  t.after(async () => {
    await prisma.astraProof.deleteMany({where:{conversationId:{in:conversations}}});
    await prisma.astraCheckout.deleteMany({where:{conversationId:{in:conversations}}});
    await prisma.order.deleteMany({where:{astraSale:{conversationId:{in:conversations}}}});
    await prisma.chatContact.deleteMany({where:{externalId:{in:sessions.map(id=>webIdentity(id,"").externalId)}}});
    await prisma.shopAssistantLog.deleteMany({where:{sessionId:{in:sessions}}});
    await prisma.product.deleteMany({where:{code:{in:codes}}});
    await prisma.astraDeliveryChannel.deleteMany({where:{channel:"WEB"}});
    await prisma.storeSettings.deleteMany({where:{id:1}});
    await prisma.$disconnect();
  });
  await prisma.astraDeliveryChannel.create({data:{channel:"WEB",enabledFrom:new Date(0)}});
  await prisma.storeSettings.create({data:{id:1,botMasterSwitch:true}});
  await prisma.product.createMany({data:codes.map(code=>({
    code,slug:code,name:"Parlante "+code,stockUnits:5,unitPrice:45,wholesalePrice:39,wholesaleMinQty:3,
    imageUrl:"/uploads/products/qa.webp",
  }))});
  const lookup = t.mock.method(globalThis,"fetch",async () => { throw Error("No se requiere un servicio local"); });
  await t.test("Una categoría sin código ni verbo ofrece modelos sin iniciar un pedido", async () => {
    const sessionId = sessions[2], conversationId = conversations[2];
    await createShopAssistantLog({sessionId,userMessage:"Compartí mis datos de contacto."},testWebContact(sessionId));
    await createShopAssistantLog({sessionId,userMessage:"parlantes"});
    const message = await prisma.chatMessage.findFirstOrThrow({where:{conversationId,content:"parlantes"}});
    const {reviewThread}=await import("./astra-review");
    const history=await reviewThread({channel:"WEB",conversationId,messageId:message.id},12);
    assert.deepEqual(history?.map(m=>m.content),["parlantes", "¡Hola, Demo! ¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?"]);
    assert.equal(await prisma.chatMessage.count({where:{conversationId}}),2);
    assert.ok(await webChatSale(conversationId,message.id,message.createdAt));
    const replies = await readWebAgents(sessionId);
    // The storefront renders model codes on the gallery cards instead of repeating them in a caption.
    assert.deepEqual(replies.flatMap(m => catalogPhotoCode(m.catalogPhoto) ?? []).sort(), [...codes].sort());
    assert.ok(replies.every(m => !m.proposal));
    assert.equal(await prisma.astraSale.count({where:{conversationId}}),0);
  });
  await createShopAssistantLog({sessionId:sessions[0],userMessage:"Compartí mis datos de contacto."},
    testWebContact(sessions[0]));
  const lima = { recipient:"Prueba Local", phone:shalom.phone, district:"Villa María del Triunfo", area:"Lima", agency:"PESQUERO" };
  const high = webOrderInput.parse({...draft,shalom:lima,items:[{...line,quantity:5},{...line,code:codes[1],quantity:3}],totalCents:31200});
  const free = await verifyOrder(prisma, high, "P123");
  assert.equal(free.shippingCents,0);
  assert.match(sheetCaption(free),/gratis desde S\/ 300/);
  assert.equal(storedWebOrder({webOrder:free})?.totalCents,31200);
  await assert.rejects(verifyOrder(prisma,{...high,totalCents:32200},"P123"),/total/);
  const cart = webOrderInput.parse({...draft,items:[line,{...line,code:codes[1],priceCents:4500,quantity:1}],totalCents:17200});
  await assert.rejects(submitWebOrder({...cart,shalom:{...shalom,agency:"No existe"}}),/agencia/);
  await assert.rejects(submitWebOrder({...cart,shalom:{...shalom,agency:"AV PARRA 379"}}),/agencia/);
  await assert.rejects(submitWebOrder({...cart,totalCents:18400}),/total/);
  await assert.rejects(submitWebOrder({...cart,items:[{...cart.items[0],quantity:6}]}),/Stock/);
  const {message:{webOrder:order}} = await submitWebOrder(cart);
  assert.equal(order.subtotalCents,16200);
  assert.equal(order.totalCents,17200);
  assert.equal(order.shippingCents,1000);
  assert.equal(order.shippingPending,false);
  assert.equal(order.items[0].wholesale,true);
  assert.equal(storedWebOrder({webOrder:{...order,shippingCents:1}}),undefined);
  assert.match(webOrderText(order),/JR MAYRO/);
  assert.match(sheetCaption(order),/Pago a Super S\/ 172.00/);
  assert.match(sheetCaption(order),/Incluimos S\/ 10/);
  assert.equal((await verifyOrder(prisma,order,order.number,1000)).totalCents,17200);
  await assert.rejects(verifyOrder(prisma,order,order.number,0),/Shalom/);
  await assert.rejects(verifyOrder(prisma,{...cart,totalCents:16200},order.number),/total/);
  const legacy = storedWebOrder({webOrder:{...order, shalomTransfer:undefined,shippingCents:0,totalCents:16200}});
  assert.ok(legacy);
  assert.equal((await verifyOrder(prisma,legacy,order.number,0)).totalCents,16200);
  assert.doesNotMatch(sheetCaption(legacy),/Incluimos|gratis/);
  await assert.rejects(verifyOrder(prisma,order,order.number,100),/Shalom/);
  assert.equal((await submitWebOrder(cart)).message.webOrder.number,order.number);
  assert.equal(lookup.mock.callCount(),0);
  await assert.rejects(submitWebOrder({...cart,shalom:{...shalom,recipient:"Otra persona"}}),/procesado/);
  const saved = await prisma.order.findUniqueOrThrow({where:{orderNumber:order.number},
    include:{astraSale:{include:{handoff:true}}}});
  assert.equal(Number(saved.total),172);
  assert.equal(saved.astraSale?.shippingCents,1000);
  assert.equal(saved.customerName,"Prueba De la Cruz");
  assert.equal(saved.customerDocumentType,"DNI");
  assert.equal(saved.customerDocumentNumber,shalom.dni);
  const {readCrm} = await import("./chat-crm");
  const actor = {userId:"test-admin",role:"ADMIN"};
  const chatView = await readCrm(prisma,actor,{channel:"WEB",conversationId:conversations[0]});
  assert.equal(chatView.orders.find(item=>item.id===saved.id)?.dni,shalom.dni);
  assert.equal((await readCrm(prisma,actor)).orders.find(item=>item.id===saved.id)?.dni,null);
  assert.equal(order.shalom?.address,"Jr. Mayro N° 344");
  assert.ok(saved.customerAddress?.includes(order.shalom.address));
  assert.equal(order.shalom.dniLast4,"4567");
  assert.ok(!JSON.stringify(order).includes(shalom.dni));
  assert.ok(!webOrderText(order).includes(shalom.dni));
  const old = {district:shalom.district,area:shalom.area,agency:shalom.agency,recipient:"Prueba",phone:shalom.phone};
  assert.ok(storedWebOrder({webOrder:{...order,shalom:old}}));
  assert.equal(saved.customerPhone,shalom.phone);
  assert.match(saved.customerAddress!,/Shalom.*Huánuco/);
  assert.equal(saved.status,"PENDING");
  assert.equal(saved.astraSale?.handoff,null);
  assert.equal(saved.astraSale?.confirmedAt,null);
  await t.test("Astra avisa el saldo con traslado y admite más abonos, sin duplicar ni confirmar", async t => {
    const {saveWebAttachment}=await import("./web-voice");
    const {inspectReceipt}=await import("./astra-receipt-ocr");
    const {extractReceipt}=await import("./receipt-fields");
    const {mkdtemp,rm}=await import("node:fs/promises");
    const {tmpdir}=await import("node:os");
    const {join}=await import("node:path");
    const dir=await mkdtemp(join(tmpdir(),"shalom-proof-"));
    const oldDir=process.env.WEB_VOICE_DIR;
    process.env.WEB_VOICE_DIR=dir;
    t.after(async()=>{
      if(oldDir)process.env.WEB_VOICE_DIR=oldDir;else delete process.env.WEB_VOICE_DIR;
      await rm(dir,{recursive:true,force:true});
    });
    const send=async (text:string, viaChat=false) => {
      const id=randomUUID();
      const upload=()=>saveWebAttachment(sessions[0],id,Buffer.from(text),true,viaChat?undefined:{number:order.number,method:"Yape"});
      await upload();
      await upload();
      // An unclassified chat image must not invalidate the previous balance.
      assert.equal((await readWebAgents(sessions[0])).some(m=>m.proofFor),viaChat);
      await inspectReceipt(async bytes=>extractReceipt(bytes.toString()));
      return readWebAgents(sessions[0]);
    };
    const partial="Yapeaste S/ 162.00 Operación QA123456";
    const first=(await send(partial)).filter(m=>m.proofFor);
    assert.equal(first.length,1);
    assert.equal(first[0].proofFor,order.number);
    assert.match(first[0].text,/162\.00 de S\/ 172\.00.*\n.*Faltan S\/ 10\.00/);
    assert.doesNotMatch(first[0].text,/QA123456/);
    assert.ok(!(await readWebAgents(sessions[2])).some(m=>m.proofFor));
    const repeated=(await send(partial)).filter(m=>m.proofFor);
    assert.equal(repeated.length,1);
    assert.match(repeated[0].text,/una sola vez.*\n.*Faltan S\/ 10\.00/);
    const next=await send("Yapeaste S/ 6.75 Operación QA456789",true);
    assert.match(next.find(m=>m.proofFor)!.text,/Faltan S\/ 3\.25/);
    const done=await send("Yapeaste S/ 3.25 Operación QA456788");
    assert.ok(!done.some(m=>m.proofFor||m.text.includes("Faltan S/")));
    assert.ok(done.some(m=>m.text.includes("cubren el total de S/ 172.00")));
    assert.equal(await prisma.astraProof.count({where:{orderId:saved.id}}),4);
    assert.equal((await prisma.order.findUniqueOrThrow({where:{id:saved.id}})).status,"PENDING");
    const invalid=await send("Imagen ilegible");
    assert.ok(!invalid.some(m=>m.proofFor||m.text.includes("cubren el total")));
  });
  const sessionId = sessions[1], conversationId = conversations[1];
  await createShopAssistantLog({sessionId,userMessage:"Compartí mis datos de contacto."},testWebContact(sessionId));
  await createShopAssistantLog({sessionId,userMessage:"Quiero 3 "+line.code});
  const message = await prisma.chatMessage.findFirstOrThrow({where:{conversationId,content:"Quiero 3 "+line.code}});
  assert.ok(await webChatSale(conversationId,message.id,message.createdAt));
  const summary = (await readWebAgents(sessionId)).find(m=>m.proposal);
  assert.ok(summary?.proposal);
  assert.match(summary.proposal.number,/^P\d{3,10}$/);
  assert.ok(summary.text.startsWith("Pedido "+summary.proposal.number+"\n"));
  await prisma.chatMessage.update({where:{id:summary.id},data:{status:"read"}});
  const input = webOrderInput.parse({...draft,sessionId,summaryId:summary.id});
  await assert.rejects(submitWebOrder({...input,items:[{...input.items[0],code:codes[1]}]}),/resumen/);
  const fromChat = await submitWebOrder(input);
  assert.equal(fromChat.message.webOrder.totalCents,12700);
  assert.equal(fromChat.message.webOrder.number,summary.proposal.number);
  await assert.rejects(submitWebOrder({...input,requestId:randomUUID()}),/resumen/);
});

test("Pedidos simultáneos en los tres canales no comparten número y un reintento lo conserva", {skip:!local}, async t => {
  const ids = Array.from({length:24},(_,i)=>["WEB","WHATSAPP","MESSENGER"][i%3]+":"+randomUUID());
  t.after(async () => {
    await prisma.chatOrderCode.deleteMany({where:{source:{in:ids}}});
    await prisma.$disconnect();
  });
  const numbers = await Promise.all(ids.map(key=>reserveChatOrderCode(prisma,key)));
  assert.equal(new Set(numbers).size,ids.length);
  assert.equal(await reserveChatOrderCode(prisma,ids[2]),numbers[2]);
});
