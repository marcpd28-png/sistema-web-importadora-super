import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/shop-assistant/presence/route";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { registerTestContact, testWebContact } from "./web-contact.fixture";
import { countOnlineCustomers, readWebPresence } from "./read-web-presence";
import { getConversations, getConversationsSchema } from "./messages-service";

const local = process.env.WEB_CHAT_TEST === "1" &&
  ["127.0.0.1", "localhost"].includes(new URL(process.env.DATABASE_URL || "http://invalid").hostname);

test("solo chats web registrados, sin cambiar mensajes ni exponer pestañas", { skip: !local }, async t => {
  const session = randomUUID(), id = randomUUID(), other = randomUUID();
  const { conversationId, externalId } = webIdentity(session, "");
  const where = { conversationId };
  const send = (tab: string, seq: number, state = "visible", origin = "http://localhost") =>
    POST(new Request("http://localhost", { method: "POST", headers: {
      origin, host: "localhost", "x-web-session": session, "x-chat-tab": tab,
      "x-chat-seq": String(seq), "x-chat-state": state,
    } }));
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: session } });
    await prisma.$disconnect();
  });
  assert.equal((await send(id, 1)).status, 204);
  assert.equal(await prisma.webChatPresence.findUnique({ where }), null);
  await registerTestContact(session);
  const chat = () => prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  const original = await chat();
  assert.equal((await send(id, 1, "visible", "http://elsewhere")).status, 403);
  assert.equal((await send("invalid", 1)).status, 400);
  await Promise.all([send(id, 1), send(other, 1)]);
  const inbox = () => getConversations(getConversationsSchema.parse({
    channel: "WEB", onlineOnly: "true", phone: original.webInboxPhone, openConversationId: conversationId,
  }));
  assert.equal((await inbox()).total, 1);
  await send(id, 3, "hidden");
  await send(id, 2);
  const read = async (advisor?: string) => (await readWebPresence([conversationId], advisor))[conversationId];
  const active = await read();
  assert.ok(active?.onlineSince);
  assert.deepEqual(Object.keys(active).sort(), ["lastSeenAt", "onlineSince", "onlineUntil"]);
  await send(other, 2, "hidden");
  const offline = await inbox();
  assert.equal(offline.total, 0);
  assert.equal(offline.openConversation?.id, conversationId);
  assert.equal((await read())?.onlineSince, null);
  assert.deepEqual(await chat(), original);
  assert.ok(await read("other-advisor"));
  await prisma.conversation.update({ where: { id: conversationId }, data: { status: "CERRADO" } });
  assert.equal(await read("other-advisor"), undefined);
  assert.ok(await read());
  await prisma.conversation.update({ where: { id: conversationId }, data: { webInboxPhone: null } });
  assert.equal(await read(), undefined);
  await send(id, 4);
  assert.equal((await prisma.webChatPresence.findUniqueOrThrow({ where })).onlineSince, null);
});

test("En línea cuenta todas las páginas, respeta asignaciones y omite historiales y conexiones vencidas", { skip: !local }, async t => {
  const key = randomUUID(), owner = randomUUID(), other = randomUUID();
  const now = new Date();
  const baseline = await countOnlineCustomers(now);
  const advisorBaseline = await countOnlineCustomers(now, owner);
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { name: key } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
    await prisma.$disconnect();
  });
  await prisma.user.createMany({ data: [owner, other].map(id => ({
    id, email: id + "@example.invalid", role: "ASESOR" as const, name: "Demo", passwordHash: "unused",
  })) });
  for (let i = 0; i < 6; i++) {
    const { conversationId, externalId } = webIdentity(randomUUID(), "");
    await prisma.conversation.create({ data: {
      id: conversationId, channel: "WEB", status: "REQUIERE_ASESOR",
      contact: { create: { channel: "WEB", name: key, externalId } },
      webInboxPhone: i === 5 ? null : testWebContact(conversationId).phone,
      ...(i === 0 || i === 1 ? { assignedUser: { connect: { id: i === 0 ? owner : other } } } : {}),
      webPresence: { create: {
        tabs: [], lastSeenAt: now, onlineSince: now,
        onlineUntil: i === 3 ? now : i === 4 ? null : new Date(now.getTime() + 55000),
      } },
    } });
  }
  assert.equal(await countOnlineCustomers(now), baseline + 3);
  assert.equal(await countOnlineCustomers(now, owner), advisorBaseline + 2);
  const page = (page: number, advisorId?: string) => getConversations(
    getConversationsSchema.parse({ onlineOnly: "true", search: key, limit: 1, page }),
    { advisorId, mobile: true },
  );
  assert.equal((await page(1)).total, 3);
  const first = await page(1, owner), second = await page(2, owner);
  assert.equal(first.total, 2);
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, false);
  assert.deepEqual(new Set([first.items[0].assignedUserId, second.items[0].assignedUserId]), new Set([owner, null]));
});
