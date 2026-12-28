import { registerTestContact } from "./web-contact.fixture";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { openAfterSales, caseStatus } from "./astra-after-sales";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["127.0.0.1", "localhost"].includes(db.hostname);
test(
  "posventa valida al comprador, separa chats, admite un reintento y no autoriza el cambio",
  { skip: !local },
  async (t) => {
    const buyer = randomUUID(),
      a = randomUUID(),
      b = randomUUID();
    const receipt = randomUUID(),
      product = "W123";
    const input = {
      action: "Cambio" as const,
      sessionId: a,
      requestId: randomUUID(),
      receipt,
      product,
      fault: "El equipo no enciende",
    };
    t.after(async () => {
      await prisma.chatContact.deleteMany({
        where: { channel: "WEB", externalId: { in: [a, b].map((s) => webIdentity(s, "").externalId) } },
      });
      await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: [a, b] } } });
      await prisma.orderItem.deleteMany({ where: { order: { orderNumber: receipt } } });
      await prisma.order.deleteMany({ where: { orderNumber: receipt } });
      await prisma.user.deleteMany({ where: { id: buyer } });
      await prisma.$disconnect();
    });
    await prisma.user.create({
      data: { id: buyer, name: "QA", email: buyer + "@example.invalid", role: "USERSHOP", passwordHash: "disabled" },
    });
    await prisma.order.create({
      data: {
        userId: buyer,
        status: "DELIVERED",
        customerName: "QA",
        customerPhone: "QA",
        orderNumber: receipt,
        total: 15,
        items: { create: { code: product, name: "Prueba", quantity: 1, unitPrice: 15, total: 15, tierLabel: "unidad" } },
      },
    });
    await assert.rejects(openAfterSales(input, buyer), /nombre y celular/);
    await Promise.all([registerTestContact(a), registerTestContact(b)]);
    const [first, retry] = await Promise.all([openAfterSales(input, buyer), openAfterSales(input, buyer)]);
    assert.deepEqual(first, retry);
    assert.equal(await openAfterSales({ ...input, product: "X123" }, buyer), null);
    assert.equal((await caseStatus(a))?.number, first?.number);
    assert.equal(await caseStatus(b), null);
    const copy = await openAfterSales({ ...input, sessionId: b }, randomUUID());
    assert.notEqual(copy?.number, first?.number);
    for (const sessionId of [a, b]) {
      const rows = await prisma.shopAssistantLog.findMany({ where: { sessionId, intent: "web-after-sales" } });
      assert.equal(rows.length, 1);
      assert.equal((rows[0].replyPayload as { verified: boolean }).verified, sessionId === a);
      assert.match(rows[0].userMessage, /Pendiente de evaluación/);
      const chat = await prisma.conversation.findUniqueOrThrow({ where: { id: webIdentity(sessionId, "").conversationId } });
      assert.equal(chat.status, "REQUIERE_ASESOR");
      assert.equal(chat.unreadCount, 1);
    }
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { orderNumber: receipt } })).status, "DELIVERED");
  },
);
