import { testWebContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { districts, storePickup } from "./delivery-quote";
import { webOrderInput, storedWebOrder, webOrderText } from "./web-order";
import { submitWebOrder, verifyOrder } from "./web-order-service";
import { webSheetCaption, sheetOrder } from "./astra-payment-sheet";
import { pendingQuote, completeQuote } from "./astra-quote";
import { reviewOrder } from "./order-review";
import { webIdentity } from "./web-inbox";
import { createShopAssistantLog } from "./shop-assistant-log";

const lima = { district:"La Punta", address:"Calle de Prueba 456", reference:"Portón verde",
  recipient:"Prueba Local", phone:"900000005" };
const line = { code:"QALIMA01", mode:"unit", priceCents:6700, quantity:3, unitsPerBox:null };
const draft = { delivery:"delivery", confirmOrder:true, lima, sessionId:randomUUID(), requestId:randomUUID(),
  items:[line], totalCents:21600 };

test("Entrega local exige destino válido y confirmación, sin importar tarifas del cliente", () => {
  assert.ok(webOrderInput.safeParse(draft).success);
  for (const changes of [
    {delivery:"pickup"}, {confirmOrder:undefined}, {items:[{...line,mode:"box"}]},
    {lima:{...lima,phone:"1234"}}, {lima:{...lima,district:"Callao inventado"}},
    {lima:{...lima,address:"12345"}}, {lima:{...lima,price:0}}, {shippingCents:0},
    {shalom:{district:"Tacna", area:"Tacna", agency:"Terminal", recipient:lima.recipient, phone:lima.phone}},
  ]) assert.equal(webOrderInput.safeParse({...draft,...changes}).success,false);
});

const url = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && url.hostname === "127.0.0.1" &&
  url.searchParams.get("schema") === "web_shalom_test" && process.env.SUPERBOT_LOCAL_SHALOM === "1";

test("50 distritos, venta con flete, cuatro derivaciones sin cobro y recojo con mapa", {skip:!local}, async t => {
  const sessions = Array.from({length:6},()=>randomUUID());
  const actorId = randomUUID();
  const conversations = sessions.map(id=>webIdentity(id,"").conversationId);
  t.after(async () => {
    await prisma.astraHandoff.deleteMany({where:{conversationId:{in:conversations}}});
    await prisma.order.deleteMany({where:{astraSale:{conversationId:{in:conversations}}}});
    await prisma.chatContact.deleteMany({where:{externalId:{in:sessions.map(id=>webIdentity(id,"").externalId)}}});
    await prisma.shopAssistantLog.deleteMany({where:{sessionId:{in:sessions}}});
    await prisma.product.deleteMany({where:{code:line.code}});
    await prisma.astraDeliveryChannel.deleteMany({where:{channel:"WEB"}});
    await prisma.storeSettings.deleteMany({where:{id:1}});
    await prisma.user.deleteMany({where:{id:actorId}});
    await prisma.$disconnect();
  });
  await prisma.astraDeliveryChannel.create({data:{channel:"WEB",enabledFrom:new Date(0)}});
  await prisma.storeSettings.create({data:{id:1,botMasterSwitch:true}});
  await prisma.user.create({data:{id:actorId,role:"ASESOR",name:"QA",email:actorId+"@example.invalid",passwordHash:"disabled"}});
  await prisma.product.create({data:{
    code:line.code,slug:line.code,name:"Producto local",stockUnits:30,unitPrice:77,wholesalePrice:67,wholesaleMinQty:3,
    imageUrl:"/uploads/products/qa.webp",
  }});
  const counts:Record<string,number> = {};
  for (const {name,price} of districts) {
    const input = webOrderInput.parse({...draft,lima:{...lima,district:name},totalCents:20100+(price??0)});
    const checked = await verifyOrder(prisma,input,"P-ABCDEF1234");
    assert.equal(checked.shippingPending,price===null);
    assert.equal(checked.shippingCents,price??0);
    const key = checked.shippingPending ? "pending" : checked.shippingCents.toString();
    counts[key]=(counts[key]??0)+1;
  }
  assert.deepEqual(counts,{1000:23,1200:7,1500:16,pending:4});
  for (const sessionId of sessions) await createShopAssistantLog({sessionId,userMessage:"Compartí mis datos de contacto."},
    testWebContact(sessionId));
  const input = webOrderInput.parse({...draft,sessionId:sessions[0]});
  await assert.rejects(submitWebOrder({...input,totalCents:20100}),/total/);
  const {message:{webOrder:paidFreight}} = await submitWebOrder(input);
  assert.equal(paidFreight.totalCents,21600);
  assert.ok(paidFreight.dispatchDay);
  assert.match(webSheetCaption(paidFreight),/La Punta/);
  assert.match(webSheetCaption(paidFreight),/216.00/);
  assert.equal(storedWebOrder({webOrder:{...paidFreight,shippingCents:0}}),undefined);
  await assert.rejects(verifyOrder(prisma,paidFreight,paidFreight.number,1000),/tarifa/);
  assert.equal((await submitWebOrder(input)).message.webOrder.number,paidFreight.number);
  await assert.rejects(submitWebOrder({...input,lima:{...lima,address:"Otra Calle 345"}}),/procesado/);
  for (const [i,district] of ["Barranco","Breña","Lince","Ventanilla"].entries()) {
    const {message:{webOrder:order}} = await submitWebOrder(webOrderInput.parse({...draft,
      requestId:randomUUID(),sessionId:sessions[i+1],lima:{...lima,district},totalCents:20100}));
    assert.equal(order.shippingPending,true);
    assert.equal(await sheetOrder(prisma,conversations[i+1],order.number),undefined);
    assert.match(webOrderText(order),/Espera el total/);
    const saved = await prisma.order.findUniqueOrThrow({where:{orderNumber:order.number},
      include:{astraSale:{include:{handoff:true}}}});
    assert.equal(saved.astraSale?.handoff?.destination,district);
    assert.equal(saved.astraSale?.handoff?.closedAt,null);
    assert.equal(saved.status,"PENDING");
    assert.ok(saved.customerAddress?.includes(district));
    assert.equal((await verifyOrder(prisma,{...order,totalCents:21900},order.number,1800)).totalCents,21900);
    if (district === "Ventanilla") {
      const chat = {channel:"WEB" as const,conversationId:conversations[i+1]};
      const actor = {role:"ASESOR",userId:actorId};
      await prisma.conversation.update({where:{id:chat.conversationId},data:{assignedUserId:actorId,botEnabled:false}});
      const task = await pendingQuote(chat,actor);
      assert.equal(task?.destination,district);
      assert.equal(task?.subtotal,20100);
      assert.match(await completeQuote(chat,actor,task!.id,1800),/219.00/);
      const sheet = await sheetOrder(prisma,chat.conversationId,order.number);
      assert.equal(sheet?.original.totalCents,21900);
      assert.equal(sheet?.original.lima?.district,district);
      assert.equal(await pendingQuote(chat,actor),null);
      const payment = {method:"YAPE",reference:"LOCAL123",amountCents:20100};
      const request = {actorId,orderId:saved.id,action:"PAYMENT_CONFIRMED" as const,payment};
      await assert.rejects(reviewOrder(prisma,request));
      await reviewOrder(prisma,{...request,payment:{...payment,amountCents:21900}});
      assert.equal(await sheetOrder(prisma,chat.conversationId,order.number),undefined);
      assert.equal((await prisma.order.findUniqueOrThrow({where:{id:saved.id}})).status,"PAID");
    }
  }
  const {message:{webOrder:pickup}} = await submitWebOrder(webOrderInput.parse({...draft,
    sessionId:sessions[5],requestId:randomUUID(),lima:undefined,delivery:"pickup",totalCents:20100}));
  assert.equal(pickup.shippingCents,0);
  assert.ok(webSheetCaption(pickup).includes(storePickup.map));
  assert.ok(webSheetCaption(pickup).includes(storePickup.address));
});
