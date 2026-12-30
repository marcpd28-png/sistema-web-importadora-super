import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/shop-assistant/presence/route";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { registerTestContact } from "./web-contact.fixture";
import { readWebPresence } from "./read-web-presence";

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
  await send(id, 3, "hidden");
  await send(id, 2);
  const read = async (advisor?: string) => (await readWebPresence([conversationId], advisor))[conversationId];
  const active = await read();
  assert.ok(active?.onlineSince);
  assert.deepEqual(Object.keys(active).sort(), ["lastSeenAt", "onlineSince", "onlineUntil"]);
  await send(other, 2, "hidden");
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
