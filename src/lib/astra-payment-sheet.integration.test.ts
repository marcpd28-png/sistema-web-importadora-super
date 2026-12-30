import { registerTestContact } from "./web-contact.fixture";
import {pendingQuote, completeQuote} from "./astra-quote";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { readWebAgents, webChatState, webMode } from "./web-chat";
import nextServer from "next/server";
import { reviewQueue } from "./astra-payment-review";
import { webIdentity } from "./web-inbox";
import { createShopAssistantLog } from "./shop-assistant-log";
import { webOrderInput } from "./web-order";
import sharp from "sharp";
import { preparePaymentCards } from "./payment-card-upload";
import { issuePaymentSheet, readPaymentCard, sheetOrder, sheetVersion, paymentJPEG } from "./astra-payment-sheet";
import { reviewOrder } from "./order-review";
import { POST as send } from "../app/api/shop-assistant/order/route";
import { POST as open } from "../app/api/shop-assistant/payment-sheet/route";
import { POST as ask } from "../app/api/shop-assistant/route";
import { GET as history } from "../app/api/shop-assistant/history/route";
import { shippingPaymentMenu } from "./web-assistant-shortcuts";

const db = new URL(process.env.DATABASE_URL || "https://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && db.hostname === "127.0.0.1" &&
  db.searchParams.get("schema") === "astra_sheet_test" && !!process.env.ASTRA_TEST_SHEET_DIR;

test("Envíos y pagos conserva el mensaje y el QR informativo sin iniciar un pedido", { skip: !isolated }, async t => {
  const sessionId = randomUUID();
  const origin = "https://shop.test";
  const headers = { origin, host: "shop.test", "content-type": "application/json" };
  const read = (session: string, extra: Record<string, string> = {}) => open(new Request(origin, {
    method: "POST", headers: { ...headers, "x-web-session": session, "x-web-menu": shippingPaymentMenu.intent, ...extra },
  }));
  t.after(() => prisma.shopAssistantLog.deleteMany({ where: { sessionId } }));
  assert.equal((await read(sessionId)).status, 404);
  t.after(() => prisma.chatContact.deleteMany({ where: { externalId: webIdentity(sessionId, "").externalId } }));
  await registerTestContact(sessionId);
  const initialState = await webChatState(sessionId);
  const response = await ask(new Request(origin, { method: "POST", headers, body: JSON.stringify({
    context: { sessionId }, message: shippingPaymentMenu.label, presentation: "web-carousel",
  }) }));
  assert.equal(response.status, 200);
  const reply = await response.json();
  assert.equal(reply.meta.intent, shippingPaymentMenu.intent);
  for (const method of ["Lima y Callao", "Shalom", "tienda", "tu motorizado", "Yape", "Plin"]) assert.ok(reply.text.includes(method));
  const image = await read(sessionId);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal(createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex"), sheetVersion);
  const restored = await history(new Request(origin, { headers: { "x-web-session": sessionId } }));
  const { messages } = await restored.json();
  assert.equal(messages.length, 2);
  assert.equal(messages[1].text, reply.text);
  assert.equal(messages[1].meta.intent, reply.meta.intent);
  assert.deepEqual(await webChatState(sessionId), initialState);
  assert.equal((await read(randomUUID())).status, 404);
  assert.equal((await read(sessionId, { origin: "https://other.test" })).status, 403);
  assert.equal((await read(sessionId, { "x-order-number": "P-0123456789" })).status, 404);
});

test("Solo la confirmación del cliente entrega una ficha privada y el aviso de abono la retira", { skip: !isolated }, async t => {
  assert.ok(await paymentJPEG());
  // This test calls POST directly, without Next's request lifecycle. The ERP export
  // runs after the response in the web app and must not contact an ERP from this test.
  t.mock.method(nextServer, "after", () => undefined);
  const code = "QA" + randomUUID().slice(0, 8), actorId = randomUUID();
  const sessions: string[] = [];
  const env = process.env.SUPER_BOT_LIVE_AI_ENABLED;
  process.env.SUPER_BOT_LIVE_AI_ENABLED = "true";
  t.after(async () => {
    process.env.SUPER_BOT_LIVE_AI_ENABLED = env;
    await prisma.astraHandoff.deleteMany({where:{conversationId:{in:sessions.map(id=>webIdentity(id,"").conversationId)}}});
    await prisma.order.deleteMany({ where: { items: { some: { code } } } });
    await prisma.chatContact.deleteMany({ where: { externalId: { in: sessions.map(id => webIdentity(id, "").externalId) } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: sessions } } });
    await prisma.product.deleteMany({ where: { code } });
    await prisma.astraDeliveryChannel.deleteMany({ where: { channel: "WEB" } });
    await prisma.storeSettings.deleteMany({ where: { id: 1 } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });
  await prisma.user.create({ data: { id: actorId, role: "ADMIN", email: actorId+"@example.invalid", name: "QA", passwordHash: "disabled" } });
  await prisma.astraDeliveryChannel.create({ data: { channel: "WEB", enabledFrom: new Date(Date.now()-30000) } });
  await prisma.storeSettings.create({ data: { id: 1, botMasterSwitch: true } });
  await prisma.product.create({ data: { code, name: "Prueba", slug: code, imageUrl: "/uploads/products/qa.webp",
    stockUnits: 8, unitPrice: 55, isVisible: true } });
  const headers = { origin: "https://shop.test", host: "shop.test", "content-type": "application/json" };
  function draft(confirm = true, sessionId: string = randomUUID()) {
    sessions.push(sessionId);
    return webOrderInput.parse({ sessionId, requestId: randomUUID(), delivery: "pickup", totalCents: 5500,
      ...(confirm ? { confirmOrder: true } : {}),
      items: [{ code, quantity: 1, unitsPerBox: null, priceCents: 5500, mode: "unit" }] });
  }
  const submit = (input: object) => send(new Request("https://shop.test/api/shop-assistant/order", {
    method: "POST", headers, body: JSON.stringify(input),
  }));
  const read = (sessionId: string, number: string, origin = headers.origin) => open(new Request("https://shop.test/api/shop-assistant/payment-sheet", {
    method: "POST", headers: { ...headers, origin, "x-web-session": sessionId, "x-order-number": number },
  }));
  const active = async (id: string) => (await readWebAgents(id)).filter(m => m.paymentSheet);
  const cart = draft();
  await registerTestContact(cart.sessionId);
  assert.equal((await submit({ ...cart, totalCents: 1 })).status, 409);
  assert.equal((await active(cart.sessionId)).length, 0);
  const [one, retry] = await Promise.all([submit(cart), submit(cart)]);
  const initial = await one.json();
  assert.deepEqual(initial, await retry.json());
  const number = initial.message.webOrder.number;
  const messages = await active(cart.sessionId);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].paymentSheet, number);
  assert.equal(webMode(await webChatState(cart.sessionId)), "bot");
  assert.match(messages[0].text, /55\.00/);
  assert.equal((await read(randomUUID(), number)).status, 404);
  assert.equal((await read(cart.sessionId, number, "https://other.test")).status, 403);
  const file = await read(cart.sessionId, number);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/jpeg");
  assert.match(file.headers.get("cache-control")!, /no-store/);
  assert.equal(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"), sheetVersion);
  await prisma.product.update({ where: { code }, data: { stockUnits: 0 } });
  assert.equal((await read(cart.sessionId, number)).status, 404);
  await prisma.product.update({ where: { code }, data: { stockUnits: 8 } });
  await createShopAssistantLog({ sessionId: cart.sessionId, userMessage: "Ya pagué " + number });
  assert.equal((await read(cart.sessionId, number)).status, 404);
  assert.equal((await active(cart.sessionId)).length, 0);
  assert.ok((await readWebAgents(cart.sessionId)).some(m=>m.proofFor===number && m.paymentReported));
  const pending = await prisma.order.findUniqueOrThrow({ where: { orderNumber: number }, include: { astraSale: true } });
  assert.equal(pending.status, "PENDING");
  assert.ok(pending.astraSale?.paymentReportedAt);
  assert.equal(await prisma.order.count({ where: { ...reviewQueue, id: pending.id } }), 1);
  await reviewOrder(prisma, { actorId, orderId: pending.id, action: "PAYMENT_CONFIRMED",
    payment: { method: "YAPE", reference: "TEST1234", amountCents: 5500 } });
  assert.equal((await read(cart.sessionId, number)).status, 404);
  assert.equal(await prisma.order.count({ where: { ...reviewQueue, id: pending.id } }), 0);
  const shipping = draft();
  await registerTestContact(shipping.sessionId);
  assert.equal((await submit({ ...shipping, delivery: "delivery", totalCents: 6500 })).status, 409);
  const receipt=await (await submit({...shipping,delivery:"delivery"})).json();
  const freight=receipt.message.webOrder;
  assert.equal(freight.shippingPending,true);
  assert.equal(freight.totalCents,5500);
  const destination={channel:"WEB" as const,conversationId:webIdentity(shipping.sessionId,"").conversationId};
  const admin={userId:actorId,role:"ADMIN"};
  await prisma.conversation.update({ where: { id: destination.conversationId }, data: { assignedUserId: actorId } });
  const task=await pendingQuote(destination,admin);
  assert.equal(task?.subtotal,5500);
  const orderId=(await prisma.order.findUniqueOrThrow({where:{orderNumber:freight.number}})).id;
  const check={actorId,orderId,action:"PAYMENT_CONFIRMED" as const, payment:{method:"YAPE",reference:"TEST4321",amountCents:5500}};
  await assert.rejects(reviewOrder(prisma,check),/cotización/);
  assert.equal((await active(shipping.sessionId)).length,0);
  assert.equal((await read(shipping.sessionId,freight.number)).status,404);
  await assert.rejects(completeQuote(destination,{userId:"otro",role:"ASESOR"},task!.id,250));
  await assert.rejects(completeQuote(destination,admin,task!.id,-5));
  assert.match(await completeQuote(destination,admin,task!.id,1250),/67.50.*enviada/);
  await assert.rejects(completeQuote(destination,admin,task!.id,900));
  const [delivery]=await active(shipping.sessionId);
  assert.match(delivery.text,/12.50.*67.50/);
  assert.equal((await read(shipping.sessionId,freight.number)).status,200);
  await assert.rejects(reviewOrder(prisma,check));
  await reviewOrder(prisma,{...check,payment:{...check.payment,amountCents:6750}});
  assert.equal((await read(shipping.sessionId,freight.number)).status,404);
  const box=draft();
  await registerTestContact(box.sessionId);
  const boxChat={channel:"WEB" as const,conversationId:webIdentity(box.sessionId,"").conversationId};
  await createShopAssistantLog({sessionId:box.sessionId,userMessage:"q trae la caja"});
  assert.equal(await pendingQuote(boxChat,admin),null);
  await createShopAssistantLog({sessionId:box.sessionId,userMessage:"quiero presio x kajon"});
  await prisma.conversation.update({ where: { id: boxChat.conversationId }, data: { assignedUserId: actorId } });
  assert.equal((await pendingQuote(boxChat,admin))?.kind,"carton");
  assert.match((await readWebAgents(box.sessionId)).at(-1)?.text ?? "", /asesora.*cajón/);
  assert.equal((await active(box.sessionId)).length,0);
  const multiple = draft(false);
  await registerTestContact(multiple.sessionId);
  await submit(multiple);
  const second = await (await submit(draft(false, multiple.sessionId))).json();
  await createShopAssistantLog({ sessionId: multiple.sessionId, userMessage: "Confirmo mi pedido" });
  assert.equal((await active(multiple.sessionId)).length, 0);
  await createShopAssistantLog({ sessionId: multiple.sessionId, userMessage: "Confirmo mi pedido " + second.message.webOrder.number });
  assert.deepEqual((await active(multiple.sessionId)).map(m => m.paymentSheet), [second.message.webOrder.number]);
  const legacy = draft(false);
  await registerTestContact(legacy.sessionId);
  const old = (await (await submit(legacy)).json()).message.webOrder.number;
  const say = (userMessage: string) => createShopAssistantLog({ sessionId: legacy.sessionId, userMessage });
  await say("Sí");
  await say("Me interesa");
  await say("Confirmo mi pedido " + number);
  await say("Confirmo mi pedido pero quiero cancelar");
  assert.equal((await read(legacy.sessionId, old)).status, 404);
  await say("Confirmo mi pedido");
  await say("Confirmo mi pedido " + old);
  assert.equal((await active(legacy.sessionId)).length, 1);
  const id = (await prisma.order.findUniqueOrThrow({ where: { orderNumber: old } })).id;
  await reviewOrder(prisma, { actorId, orderId: id, action: "CANCELED", note: "Prueba" });
  assert.equal((await read(legacy.sessionId, old)).status, 404);
  assert.equal((await active(legacy.sessionId)).length, 0);
  const reported = draft();
  await registerTestContact(reported.sessionId);
  await submit({ ...reported, note: "Ya pagué por Yape" });
  assert.equal((await active(reported.sessionId)).length, 0);
  // Manual selection must stay bound to the order, including after archival.
  const manual = draft(false);
  await registerTestContact(manual.sessionId);
  const manualNumber = (await (await submit(manual)).json()).message.webOrder.number;
  const conversationId = webIdentity(manual.sessionId, "").conversationId;
  const form = new FormData();
  for (const name of ["blue", "green"]) {
    const png = await sharp({ create: { width: 80, height: 80, channels: 3, background: name } }).png().toBuffer();
    form.append("file", new Blob([new Uint8Array(png)]), name + ".png");
    form.append("name", name);
  }
  const cards = await preparePaymentCards(form, actorId);
  t.after(() => prisma.paymentCard.deleteMany({ where: { createdBy: actorId } }));
  await prisma.paymentCard.createMany({ data: cards });
  await prisma.$transaction(async tx => {
    const match = await sheetOrder(tx, conversationId, manualNumber);
    assert.ok(match);
    for (const card of [cards[1], cards[0]]) {
      await issuePaymentSheet(tx, conversationId, match.id, match.original, new Date(), card.version);
    }
  });
  assert.equal((await active(manual.sessionId)).length, 1);
  const version = cards[1].version;
  await prisma.paymentCard.update({ where: { version }, data: { archivedAt: new Date() } });
  assert.equal(await readPaymentCard(prisma, version), null);
  const chosen = await read(manual.sessionId, manualNumber);
  assert.equal(chosen.status, 200);
  assert.equal(createHash("sha256").update(new Uint8Array(await chosen.arrayBuffer())).digest("hex"), version);
  assert.equal((await read(cart.sessionId, manualNumber)).status, 404);
  await prisma.paymentCard.update({ where: { version }, data: { jpeg: cards[0].jpeg } });
  assert.equal((await read(manual.sessionId, manualNumber)).status, 503);
  const paused = draft();
  await registerTestContact(paused.sessionId);
  await prisma.storeSettings.update({ where: { id: 1 }, data: { botMasterSwitch: false } });
  await submit(paused);
  assert.equal((await active(paused.sessionId)).length, 0);
});
