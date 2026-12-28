import { registerTestContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { submitWebOrder } from "./web-order-service";
import { webIdentity } from "./web-inbox";
import { readWebAgents } from "./web-chat";
import { reviewOrder } from "./order-review";
import { createShopAssistantLog } from "./shop-assistant-log";
import { getAdminOrders } from "./orders-service";
import { paymentNotice } from "./astra-wallet";
import { catalogReferral } from "./astra-sale-order";
import { salesReport } from "./astra-sales-report";
import { refreshOrder, orderContext } from "./astra-web-order";
import { reviewThread } from "./astra-review";
import { POST } from "../app/api/integrations/astra-credit/route";

const url = new URL(process.env.DATABASE_URL || "http://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && url.hostname === "127.0.0.1" &&
  url.searchParams.get("schema")?.startsWith("astra_sales");

test("Pedidos del chat, validación independiente, reintentos, abonos y exclusión de pruebas", { skip: !isolated }, async t => {
  const actorId = randomUUID(), code = "TEST-" + randomUUID();
  const sessions: string[] = [];
  const secret = randomBytes(32).toString("hex");
  const config = { account: randomUUID() };
  const campaign = catalogReferral("Catálogo\nhttps://tiendavirtualsuper.com/catalogo?buscar=ventilador\n¿Te interesa?")!;
  const source = { channel: "MESSENGER", conversationId: randomUUID(), messageId: randomUUID() };
  t.after(async () => {
    delete process.env.ASTRA_CREDIT_WEBHOOK_SECRET;
    delete process.env.ASTRA_CREDIT_ACCOUNT;
    for (const method of ["YAPE","PLIN"]) {
      delete process.env["ASTRA_CREDIT_" + method + "_ACCOUNT"];
      delete process.env["ASTRA_CREDIT_" + method + "_WEBHOOK_SECRET"];
    }
    await prisma.order.deleteMany({ where: { items: { some: { code } } } });
    await prisma.astraReferral.deleteMany({ where: { id: campaign.id } });
    await prisma.astraDispatch.deleteMany({ where: source });
    await prisma.chatContact.deleteMany({ where: { externalId: { in: sessions.map(id => webIdentity(id, "").externalId) } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: sessions } } });
    await prisma.product.deleteMany({ where: { code } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });
  await prisma.user.create({ data: { id: actorId, role: "ADMIN", name: "QA", email: actorId + "@example.invalid", passwordHash: "disabled" } });
  await prisma.product.create({ data: { name: "Ventilador de prueba", code, slug: code, stockUnits: 10,
    imageUrl: "/uploads/products/qa.webp", unitPrice: 50, wholesalePrice: 40, wholesaleMinQty: 3, isVisible: true } });
  const base = await salesReport(prisma, "todas", 1);
  async function make(qty = 1, withBot = true, referral?: string) {
    const sessionId = randomUUID(), requestId = randomUUID();
    const { conversationId, externalId } = webIdentity(sessionId, "");
    sessions.push(sessionId);
    const c = await prisma.chatContact.create({ data: { channel: "WEB", externalId, name: "Prueba" } });
    await prisma.conversation.create({ data: { id: conversationId, contactId: c.id, channel: "WEB" } });
    if (withBot) await prisma.chatMessage.create({ data: {
      id: "astra-" + randomUUID(), conversationId, createdAt: new Date(Date.now() - 2000), status: "sent",
      content: "Ventilador (" + code + ") a S/ 50.00", senderType: "BOT", direction: "OUTBOUND", metadata: { astra: true },
    } });
    const unit = qty >= 3 ? 4000 : 5000;
    const draft = { sessionId, requestId, delivery: "pickup" as const, note: "Ya pagué por Yape", referral,
      items: [{ code, quantity: qty, mode: "unit" as const, unitsPerBox: null, priceCents: unit }], totalCents: unit * qty };
    await registerTestContact(sessionId);
    const [first, retry] = await Promise.all([submitWebOrder(draft), submitWebOrder(draft)]);
    assert.deepEqual(first, retry);
    const receipt = first.message.webOrder.number;
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: receipt }, include: { astraSale: true } });
    assert.equal(order.astraSale?.conversationId, conversationId);
    assert.equal(order.status, "PENDING");
    assert.equal(order.astraSale?.webOffer, withBot);
    return { sessionId, conversationId, order, event: { ...config, receipt, reference: randomBytes(8).toString("hex") + "10",
      currency: "PEN", direction: "CREDIT", status: "SETTLED", amountCents: draft.totalCents, method: "YAPE",
      settledAt: new Date().toISOString() } };
  }
  async function credit(event: object, key = secret, offset = 0) {
    const body = JSON.stringify(event);
    const ts = String(Math.floor(Date.now() / 1000) + offset);
    const mac = createHmac("sha256", Buffer.from(key, "hex")).update(ts + "." + body).digest("hex");
    return POST(new Request("https://store.test/api/integrations/astra-credit", { method: "POST", body,
      headers: { "content-length": String(Buffer.byteLength(body)), "content-type": "application/json",
        "x-credit-time": ts, "x-credit-signature": mac } }));
  }
  const a = await make(3);
  const history = (await reviewThread({ channel: "WEB", conversationId: a.conversationId, messageId: "" }, 6))!;
  const ask = { ...history[0], id: "shop:inquiry", webOrder: undefined, content: "Ya pagué por Yape", createdAt: new Date() };
  const context = orderContext(a.conversationId, [ask, ...history], 6)!;
  assert.equal(context.ref.topic, "payment");
  for (const content of ["Ya pagué con Plin", "Te yapeé", "Ya plineé", "Ya realicé mi pago por Yape"]) {
    const match = orderContext(a.conversationId, [{ ...ask, content }, ...history], 6);
    assert.equal(match?.ref.topic, "payment", content);
  }
  const methods = orderContext(a.conversationId, [{ ...ask, content: "¿Aceptan Plin?" }, ...history], 6)!;
  assert.equal(methods.ref.topic, "methods");
  assert.match((await refreshOrder(methods.ref))!, /Yape Empresa, Plin.*pendiente/);
  assert.match((await refreshOrder(context.ref))!, /pendiente.*no vuelvas a pagar/);
  assert.equal(await refreshOrder({ ...context.ref, conversationId: randomUUID() }), undefined);
  assert.equal(orderContext(a.conversationId, [{ ...ask, content: "Ya pagué por Yape pero quiero una devolución" }, ...history], 6), undefined);
  delete process.env.ASTRA_CREDIT_WEBHOOK_SECRET;
  assert.equal((await credit(a.event)).status, 404);
  process.env.ASTRA_CREDIT_WEBHOOK_SECRET = secret;
  process.env.ASTRA_CREDIT_ACCOUNT = config.account;
  assert.equal((await credit(a.event, randomBytes(32).toString("hex"))).status, 401);
  assert.equal((await credit(a.event, secret, -600)).status, 401);
  for (const change of [{ currency: "USD" }, { direction: "DEBIT" }, { account: "otra" }, { status: "PENDING" },
    { amountCents: 11999 }, { amountCents: 12001 }, { settledAt: "2023-01-02T01:00:00Z" }, { receipt: "P-1111111111" }]) {
    assert.ok((await credit({ ...a.event, ...change })).status >= 400);
  }
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: a.order.id } })).status, "PENDING");
  const responses = await Promise.all([credit(a.event), credit(a.event)]);
  assert.deepEqual((await Promise.all(responses.map(async r => (await r.json()).result))).sort(), ["applied","duplicate"]);
  const notices = (await readWebAgents(a.sessionId)).filter(m => m.id.startsWith("shop-status-"));
  assert.equal(notices.length, 1);
  assert.match((await refreshOrder(context.ref))!, /120\.00.*confirmado/);
  assert.match((await refreshOrder(methods.ref))!, /120\.00.*confirmado/);
  const updated = (await reviewThread({ channel: "WEB", conversationId: a.conversationId, messageId: "" }, 6))!;
  const details = orderContext(a.conversationId, [{ ...ask, createdAt: new Date(), content: "¿Cuánto debo pagar?" }, ...updated], 6)!;
  assert.equal(details.recheck, true);
  assert.match((await refreshOrder(details.ref))!, /Total pagado de S\/ 120\.00/);
  assert.ok(notices[0].text.includes(a.event.receipt) && !notices[0].text.includes(a.event.reference));
  const b = await make(2);
  assert.equal((await credit({ ...b.event, reference: a.event.reference })).status, 409);
  const manual = { actorId, orderId: b.order.id, action: "PAYMENT_CONFIRMED" as const };
  await assert.rejects(reviewOrder(prisma, { ...manual, note: "Dice que ya pagó" }));
  await assert.rejects(reviewOrder(prisma, { ...manual, payment: { ...b.event, method: "PLIN", amountCents: 100 } }));
  await reviewOrder(prisma, { ...manual, payment: { method: "PLIN", reference: b.event.reference, amountCents: 10000 } });
  const c = await make();
  await prisma.chatMessage.create({ data: { conversationId: c.conversationId, senderType: "AGENT",
    content: "Revisamos tu pedido", direction: "OUTBOUND" } });
  assert.equal((await credit(c.event)).status, 200);
  const d = await make(1, false);
  assert.equal((await credit(d.event)).status, 200);
  const fake = await make();
  await prisma.order.update({ where: { id: fake.order.id }, data: { isTest: true } });
  assert.equal((await credit(fake.event)).status, 409);
  await prisma.astraDispatch.create({ data: { ...source, state: "accepted" } });
  await prisma.astraReferral.create({ data: { id: campaign.id, conversationId: source.conversationId,
    messageId: source.messageId, outboundId: "test" } });
  const token = campaign.body.split("#astra=")[1].split("\n")[0];
  assert.equal((await make(1, false, token)).order.astraSale?.referralId, campaign.id);
  assert.equal((await make(1, false, token)).order.astraSale?.referralId, null);
  const result = await salesReport(prisma, "todas", 1);
  assert.deepEqual(result.stats.map((s,i) => s.count - base.stats[i].count), [1,1,1,1,0]);
  assert.equal(result.stats[0].amount - base.stats[0].amount, 120);
  assert.equal(result.waiting - base.waiting, 2);
  await reviewOrder(prisma, { actorId, orderId: a.order.id, action: "CANCELED", note: "Cancelado en prueba" });
  assert.equal((await salesReport(prisma, "todas", 1)).stats[0].count, base.stats[0].count);
  assert.equal((await credit(a.event)).status, 409);
  assert.match((await refreshOrder(context.ref))!, /cancelado/);
  assert.match((await refreshOrder(methods.ref))!, /cancelado/);
  // Two transfers of exactly the same amount into different accounts.
  const yape = await make(), plin = await make();
  const yapeKey = randomBytes(32).toString("hex"), plinKey = randomBytes(32).toString("hex");
  process.env.ASTRA_CREDIT_YAPE_ACCOUNT = randomUUID();
  assert.equal((await credit(yape.event)).status, 404);
  process.env.ASTRA_CREDIT_YAPE_WEBHOOK_SECRET = yapeKey;
  process.env.ASTRA_CREDIT_PLIN_ACCOUNT = randomUUID();
  process.env.ASTRA_CREDIT_PLIN_WEBHOOK_SECRET = yapeKey;
  assert.equal((await credit(yape.event, yapeKey)).status, 404);
  process.env.ASTRA_CREDIT_PLIN_WEBHOOK_SECRET = plinKey;
  const y = { ...yape.event, account: process.env.ASTRA_CREDIT_YAPE_ACCOUNT };
  const p = { ...plin.event, method: "PLIN", account: process.env.ASTRA_CREDIT_PLIN_ACCOUNT };
  assert.equal(y.amountCents, p.amountCents);
  assert.equal((await credit(plin.event)).status, 401);
  assert.equal((await credit({ ...p, method: "YAPE" }, plinKey)).status, 401);
  assert.equal((await credit({ ...p, account: y.account }, plinKey)).status, 401);
  assert.equal((await credit(p, yapeKey)).status, 401);
  assert.equal((await credit({ ...p, receipt: undefined }, plinKey)).status, 401);
  assert.equal((await credit(p, plinKey)).status, 200);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: yape.order.id } })).status, "PENDING");
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: plin.order.id } })).paymentMethod, "PLIN");
  assert.equal((await credit({ ...y, reference: p.reference }, yapeKey)).status, 409);
  assert.equal((await credit(y, yapeKey)).status, 200);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: yape.order.id } })).paymentMethod, "YAPE");
  assert.equal((await salesReport(prisma, "todas", 1)).stats[0].count - base.stats[0].count, 2);
  const inbox = () => getAdminOrders({ page: 1, status: "REVIEW" });
  const before = (await inbox()).totalResults;
  const customer = await make();
  const say = (userMessage: string) => createShopAssistantLog({ sessionId: customer.sessionId, userMessage });
  for (const t of ["¿Ya llegó mi pago?", "Aceptan Plin", "No he pagado", "Ya pagué, quiero devolución",
    "¿Ya pagué?", "pagar por BCP", "Ya pagué por Interbank, pero tengo un reclamo"]) {
    assert.equal(paymentNotice(t), undefined);
    await say(t);
  }
  await say("Ya pagué " + plin.event.receipt);
  assert.equal((await inbox()).totalResults, before);
  await Promise.all([say("Ya pagué por BCP"), say("Ya pagué por BCP")]);
  const pending = await inbox();
  assert.equal(pending.totalResults, before + 1);
  const queued = pending.orders.find(o => o.id === customer.order.id)!;
  assert.equal(queued.astraSale?.reportedMethod, "BCP");
  assert.equal(queued.status, "PENDING");
  assert.equal(queued.paymentMethod, null);
  await say("Ya pagué por Plin");
  const same = (await inbox()).orders.find(o => o.id === customer.order.id)!;
  assert.deepEqual(same.astraSale, queued.astraSale);
  const reportRef = { ...context.ref, number: customer.event.receipt, conversationId: customer.conversationId,
    messageId: customer.order.astraSale!.receiptId };
  assert.match((await refreshOrder(reportRef))!, /equipo verificará.*No vuelvas a pagar/);
  await reviewOrder(prisma, { actorId, orderId: customer.order.id, action: "PAYMENT_CONFIRMED",
    payment: { method: "BCP", amountCents: 5000, reference: customer.event.reference } });
  await say("Ya pagué por BCP");
  assert.equal((await inbox()).totalResults, before);
  assert.match((await refreshOrder(reportRef))!, /ya está confirmado/);
  assert.equal((await readWebAgents(customer.sessionId)).filter(m => m.id.startsWith("shop-status-paid")).length, 1);
  assert.equal((await salesReport(prisma, "todas", 1)).stats[1].count - base.stats[1].count, 2);
  const other = await submitWebOrder({ sessionId: customer.sessionId, requestId: randomUUID(), delivery: "pickup",
    note: "", items: [{ code, quantity: 1, mode: "unit", unitsPerBox: null, priceCents: 5000 }], totalCents: 5000 });
  await say("Ya pagué por Interbank");
  assert.equal((await inbox()).totalResults, before);
  assert.match((await refreshOrder(reportRef))!, /varios pedidos/);
  await say("Ya pagué por Interbank " + other.message.webOrder.number);
  const second = (await inbox()).orders.find(o => o.orderNumber === other.message.webOrder.number)!;
  assert.equal(second.astraSale?.reportedMethod, "Interbank");
  await reviewOrder(prisma, { actorId, orderId: second.id, action: "CANCELED", note: "Cancelado en prueba" });
  assert.equal((await inbox()).totalResults, before);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { code } })).stockUnits, 10);
});
