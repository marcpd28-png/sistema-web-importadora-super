import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { signal, CallError } from "./web-calls";
import { webChatState, webMode } from "./web-chat";
import { transferConversation } from "./messages-service";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);

test("solo un asesor atiende la llamada y pierde acceso al transferir el chat", { skip: !local }, async t => {
  const session = randomUUID();
  const { conversationId, externalId } = webIdentity(session, "");
  const agents = [randomUUID(), randomUUID()];
  const tab = randomUUID();
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { channel: "WEB", externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: session } });
    await prisma.user.deleteMany({ where: { id: { in: agents } } });
    await prisma.$disconnect();
  });
  for (const id of agents) await prisma.user.create({ data: {
    id, role: "ASESOR", name: "Test", email: id + "@example.invalid", passwordHash: "disabled",
  } });
  const start = () => signal({ action: "start", video: false }, { session });
  const request = await start();
  assert.ok("id" in request);
  const { id } = request;
  await assert.rejects(start, CallError);
  assert.equal(webMode(await webChatState(session)), "waiting");
  const sync = { action: "sync" as const, id, tab };
  await assert.rejects(signal(sync, { session: randomUUID() }), CallError);
  await assert.rejects(signal({ action: "inbox" }, { session }), CallError);
  await assert.rejects(signal({ action: "accept", tab, id }, { session }), CallError);
  const inbox = await signal({ action: "inbox" }, { agent: agents[0] });
  assert.ok("incoming" in inbox && inbox.incoming.length === 1);
  assert.ok(!JSON.stringify(inbox).includes(session));
  assert.deepEqual(await signal(sync, { session }), { waiting: true });
  const results = await Promise.allSettled(agents.map(agent => signal({ action: "accept", id, tab }, { agent })));
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  const [owner, other] = results[0].status === "fulfilled" ? agents : agents.reverse();
  const state = await webChatState(session);
  assert.equal(state?.assignedUserId, owner);
  assert.equal(state?.botEnabled, false);
  await assert.rejects(signal(sync, { agent: other }), CallError);
  await assert.rejects(signal({ ...sync, tab: randomUUID() }, { agent: owner }), CallError);
  const sdp = "v=0\r\nm=audio 9 RTP/AVP 0\r\n";
  await assert.rejects(signal({ ...sync, sdp: sdp + "m=video 9 RTP/AVP 0" }, { session }), CallError);
  await signal({ ...sync, sdp }, { session });
  const offer = await signal(sync, { agent: owner });
  assert.ok("sdp" in offer && offer.sdp === sdp);
  const history = await prisma.shopAssistantLog.findMany({ where: { sessionId: session } });
  assert.equal(history.length, 1);
  assert.equal(history[0].intent, "web-call");
  assert.ok(!JSON.stringify(history).includes("m=audio"));
  await transferConversation(conversationId, other, { id: owner, isMessagingOwner: false });
  assert.deepEqual(await signal(sync, { agent: owner }), { ended: true });
  const next = await start();
  assert.ok("id" in next);
  assert.deepEqual(await signal({ action: "inbox" }, { agent: owner }), { incoming: [] });
  await assert.rejects(signal({ action: "reject", id: next.id }, { agent: owner }), CallError);
  await signal({ action: "reject", id: next.id }, { agent: other });
  assert.deepEqual(await signal({ ...sync, id: next.id }, { session }), { ended: true });
});
