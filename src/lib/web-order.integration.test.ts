import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { storedWebOrder, type WebOrderInput } from "./web-order";
import { POST } from "../app/api/shop-assistant/order/route";
import { GET } from "../app/api/shop-assistant/history/route";
import { claimConversation, getConversationMessages, isAdvisorConversationAccessible } from "./messages-service";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);

test("el pedido web se valida, se envía una sola vez y conserva su precio y asesor", { skip: !local }, async t => {
  const sessionId = randomUUID();
  const actor = randomUUID();
  const code = "TEST-" + randomUUID();
  const { conversationId, externalId } = webIdentity(sessionId, "");
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId, channel: "WEB" } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.product.deleteMany({ where: { code } });
    await prisma.user.deleteMany({ where: { id: actor } });
    await prisma.$disconnect();
  });
  await prisma.user.create({ data: {
    id: actor, role: "ASESOR", name: "QA", email: actor + "@example.invalid", passwordHash: "disabled",
  } });
  await prisma.product.create({ data: {
    name: "Audífonos de prueba", code, slug: code, imageUrl: "/uploads/products/sample.webp", stockUnits: 9,
    unitPrice: 45, wholesalePrice: 39, wholesaleMinQty: 3, unitsPerBox: 6, boxPrice: 185,
  } });
  const draft: WebOrderInput = {
    sessionId, requestId: randomUUID(), items: [
      { code, quantity: 3, mode: "unit", unitsPerBox: null, priceCents: 3900 },
      { code, quantity: 1, mode: "box", unitsPerBox: 6, priceCents: 18500 },
    ],
    delivery: "delivery", note: "Por la tarde", totalCents: 31200,
  };
  const send = (data: WebOrderInput, host = "https://store.test") => POST(new Request("https://store.test/api/shop-assistant/order", {
    method: "POST", headers: { origin: host, host: "store.test", "content-type": "application/json" },
    body: JSON.stringify(data),
  }));
  assert.equal((await send(draft, "https://other.test")).status, 403);
  assert.equal((await send({ ...draft, items: [] })).status, 400);
  assert.equal((await send({ ...draft, items: [draft.items[0], draft.items[0]] })).status, 400);
  assert.equal((await send({ ...draft, totalCents: 1 })).status, 409);
  assert.equal((await send({ ...draft, items: [{ ...draft.items[0], priceCents: 100 }], totalCents: 1300 })).status, 409);
  assert.equal((await send({ ...draft, items: [{ ...draft.items[0], quantity: 4 }, draft.items[1]], totalCents: 35100 })).status, 409);
  assert.equal(await prisma.conversation.count({ where: { id: conversationId } }), 0);
  const [first, retry] = await Promise.all([send(draft), send(draft)]);
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.deepEqual(body, await retry.json());
  assert.equal(body.message.webOrder.subtotalCents, 30200);
  assert.equal(body.message.webOrder.shippingCents, 1000);
  assert.equal(body.message.webOrder.items[0].wholesale, true);
  assert.equal((await send({ ...draft, note: "Otro envío" })).status, 409);
  const conversation = () => prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  assert.equal((await conversation()).unreadCount, 1);
  assert.equal((await conversation()).status, "REQUIERE_ASESOR");
  assert.equal((await conversation()).botEnabled, false);
  assert.equal(await isAdvisorConversationAccessible(conversationId, actor), true);
  const page = await (await getConversationMessages({ conversationId, limit: 20 }, null)).json();
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].senderType, "CUSTOMER");
  assert.deepEqual(storedWebOrder(page.items[0].metadata), body.message.webOrder);
  await claimConversation(conversationId, actor);
  const next = { ...draft, requestId: randomUUID(), delivery: "pickup" as const, totalCents: 30200 };
  assert.equal((await send(next)).status, 200);
  assert.equal((await conversation()).assignedUserId, actor);
  assert.equal((await conversation()).status, "ATENDIENDO");
  await prisma.product.update({ where: { code }, data: { wholesalePrice: 42, isVisible: false } });
  assert.equal((await send({ ...draft, requestId: randomUUID() })).status, 409);
  assert.deepEqual(await (await send(draft)).json(), body);
  const history = async (id: string) => (await GET(new Request("https://store.test/history", {
    headers: { "x-web-session": id },
  }))).json();
  const restored = await history(sessionId);
  assert.deepEqual(restored.messages[0], body.message);
  assert.equal(restored.messages.length, 2);
  assert.doesNotMatch(JSON.stringify(restored), /fingerprint|sessionId|requestId/);
  assert.equal((await history(randomUUID())).messages.length, 0);
});
