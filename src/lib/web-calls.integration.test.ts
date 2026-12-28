import { registerTestContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { signal, CallError } from "./web-calls";
import { webChatState, webMode } from "./web-chat";
import { claimConversation, transferConversation } from "./messages-service";
import { GET } from "../app/api/shop-assistant/history/route";
import { ConversationAssignmentError } from "./conversation-assignment";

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
  await assert.rejects(start, /nombre y celular/);
  await registerTestContact(session);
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
  const history = await prisma.shopAssistantLog.findMany({ where: { sessionId: session, intent: "web-call" } });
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

test("solo el asesor asignado llama y solo la pestaña del cliente que acepta recibe la conexión", { skip: !local }, async t => {
  const session = randomUUID();
  const { conversationId: chat, externalId } = webIdentity(session, "");
  const agent = randomUUID();
  const other = randomUUID();
  const tab = randomUUID();
  const clientTab = randomUUID();
  const advisor = { agent, name: "María Pérez" };
  const dial = { action: "dial" as const, chat, tab, video: true };
  const live = async (token = session) => (await GET(new Request("https://store.test/history?live=1", {
    headers: { "x-web-session": token },
  }))).json();
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { channel: "WEB", externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: session } });
    await prisma.user.deleteMany({ where: { id: { in: [agent, other] } } });
    await prisma.$disconnect();
  });
  for (const id of [agent, other]) await prisma.user.create({ data: {
    id, role: "ASESOR", name: "QA", email: id + "@example.invalid", passwordHash: "disabled",
  } });
  const { createShopAssistantLog } = await import("./shop-assistant-log");
  await registerTestContact(session);
  await createShopAssistantLog({ sessionId: session, userMessage: "Asesor", finalReply: "En cola", intent: "web-advisor" });
  await assert.rejects(signal(dial, { session }), CallError);
  await assert.rejects(signal(dial, advisor), ConversationAssignmentError);
  await claimConversation(chat, agent);
  await assert.rejects(signal(dial, { agent: other }), ConversationAssignmentError);
  const call = await signal(dial, advisor);
  assert.ok("id" in call);
  const { id } = call;
  const sync = { action: "sync" as const, id, tab };
  const accept = { action: "accept" as const, id, tab: clientTab };
  const invitation = await live();
  assert.deepEqual(invitation.incoming, { id, name: "María", video: true });
  assert.equal(invitation.messages.length, 1);
  assert.ok(!JSON.stringify(invitation).includes(agent));
  assert.equal((await live(randomUUID())).incoming, undefined);
  assert.deepEqual(await signal({ action: "inbox" }, advisor), { incoming: [] });
  assert.deepEqual(await signal(sync, advisor), { waiting: true });
  await assert.rejects(signal(dial, advisor), CallError);
  await assert.rejects(signal(accept, advisor), CallError);
  await assert.rejects(signal(accept, { session: randomUUID() }), CallError);
  await assert.rejects(signal({ ...sync, tab: clientTab }, { session }), CallError);
  assert.deepEqual(await signal(accept, { session }), { accepted: true });
  assert.equal((await live()).incoming, undefined);
  await assert.rejects(signal({ ...accept, tab: randomUUID() }, { session }), CallError);
  await assert.rejects(signal({ ...sync, tab: randomUUID(), action: "end" }, { session }), CallError);
  await assert.rejects(signal(sync, { agent: other }), CallError);
  const sdp = "v=0\r\nm=audio 9 RTP/AVP 0\r\nm=video 9 RTP/AVP 0\r\n";
  await signal({ ...sync, tab: clientTab, sdp }, { session });
  const offer = await signal(sync, advisor);
  assert.ok("sdp" in offer && offer.sdp === sdp);
  await signal({ ...sync, action: "end" }, advisor);
  assert.deepEqual(await signal({ ...sync, tab: clientTab }, { session }), { ended: true });
  const voice = await signal({ ...dial, video: false }, advisor);
  assert.ok("id" in voice);
  assert.equal((await live()).incoming.video, false);
  await signal({ action: "reject", id: voice.id }, { session });
  assert.equal((await live()).incoming, undefined);
  assert.deepEqual(await signal({ ...sync, id: voice.id }, advisor), { ended: true, declined: true });
  const last = await signal(dial, advisor);
  assert.ok("id" in last);
  await transferConversation(chat, other, { id: agent, isMessagingOwner: false });
  assert.equal((await live()).incoming, undefined);
  assert.deepEqual(await signal({ ...accept, id: last.id }, { session }), { ended: true });
});
