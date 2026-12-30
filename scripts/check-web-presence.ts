import { randomInt, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { webIdentity } from "../src/lib/web-inbox";
import { countOnlineCustomers, readWebPresence } from "../src/lib/read-web-presence";
import { getConversations } from "../src/lib/messages-service";

// Exercise the deployed HTTP handler with a new closed, message-free chat.
// No customer history, outgoing channel, real phone or admin credential is used.
async function verify() {
  const origin = "http://127.0.0.1:4000";
  const session = randomUUID(), tab = randomUUID(), contactId = randomUUID();
  const { conversationId, externalId } = webIdentity(session, "");
  const phone = "+120255501" + String(randomInt(100)).padStart(2, "0");
  const post = (path: string, headers: Record<string, string> = {}) =>
    fetch(origin + path, { method: "POST", headers: { origin, ...headers },
      redirect: "error", signal: AbortSignal.timeout(10000) });
  assert.equal((await post("/api/mensajes/presencia")).status, 403);
  const write = (seq: number, state: string) => post("/api/shop-assistant/presence", {
    "x-web-session": session, "x-chat-tab": tab, "x-chat-seq": String(seq), "x-chat-state": state,
  });
  const read = async () => (await readWebPresence([conversationId]))[conversationId];
  const filtered = async () => getConversations({
    channel: "WEB", onlineOnly: true, phone, limit: 1, page: 1, includeTotal: true,
  });
  await prisma.conversation.create({ data: {
    id: conversationId, channel: "WEB", status: "CERRADO", botEnabled: false, webInboxPhone: phone,
    contact: { create: { id: contactId, channel: "WEB", name: "Prueba de conexión", phone, externalId } },
  } });
  try {
    assert.equal((await write(1, "visible")).status, 204);
    const active = await read();
    assert.ok(active?.onlineSince && active.onlineUntil && active.onlineUntil > Date.now());
    assert.ok(await countOnlineCustomers(new Date()) >= 1);
    assert.equal((await filtered()).items[0]?.id, conversationId);
    assert.equal((await write(2, "hidden")).status, 204);
    const left = await read();
    assert.equal(left.onlineSince, null);
    assert.equal(left.onlineUntil, null);
    assert.ok(left.lastSeenAt >= active.lastSeenAt);
    assert.equal((await filtered()).total, 0);
  } finally {
    const result = await prisma.chatContact.deleteMany({ where: {
      id: contactId, externalId, channel: "WEB",
      conversations: { every: { id: conversationId, status: "CERRADO", messages: { none: {} } } },
    } });
    assert.equal(result.count, 1);
    assert.equal(await prisma.webChatPresence.count({ where: { conversationId } }), 0);
  }
  console.log("Web presence verified: protected inbox, online count, filtered list, disconnect, last seen and test cleanup.");
}

verify().catch(() => {
  console.error("Web presence verification failed.");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
