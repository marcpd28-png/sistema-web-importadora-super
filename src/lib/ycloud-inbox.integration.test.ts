import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import { whatsAppUsage } from "./ycloud-usage";
import { POST } from "../app/api/webhook/ycloud/route";
import {
  claimConversation, getConversations, getConversationsSchema,
  isAdvisorConversationAccessible, sendInternalMessage, transferConversation,
} from "./messages-service";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = ["127.0.0.1", "localhost"].includes(db.hostname) && db.searchParams.get("schema") === "ycloud_test";
const sender = "+15550001111";
const customer = "+15550002222";
const secret = "test-only-secret";

async function webhook(event: object) {
  const body = JSON.stringify(event);
  const time = Math.floor(Date.now() / 1000);
  const hash = createHmac("sha256", secret).update(time + "." + body).digest("hex");
  const response = await POST(new Request("https://example.invalid", {
    method: "POST", body, headers: { "ycloud-signature": "t=" + time + ",s=" + hash },
  }));
  assert.equal(response.status, 200);
  return response.json();
}

test("YCloud en PostgreSQL temporal, permisos, ecos, multimedia, reintentos y ventana", { skip: !local }, async t => {
  process.env.YCLOUD_WEBHOOK_SECRET = secret;
  process.env.YCLOUD_WHATSAPP_FROM = sender;
  process.env.YCLOUD_API_KEY = "test-only";
  await prisma.whatsAppDelivery.deleteMany({ where: { sender } });
  process.env.YCLOUD_SERVICE_BASELINE = "";
  const uid = randomUUID();
  const fetchOriginal = global.fetch;
  const ids: string[] = [];
  const customers = [customer, "+15550003333"];
  t.after(async () => {
    global.fetch = fetchOriginal;
    await prisma.whatsAppDelivery.deleteMany({ where: { sender } });
    await prisma.chatContact.deleteMany({ where: { channel: "WHATSAPP", externalId: { in: customers } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  for (const label of ["A", "B"]) {
    const user = await prisma.user.create({ data: {
      name: label, role: "ASESOR", email: label + uid + "@example.invalid", passwordHash: "unusable",
    } });
    ids.push(user.id);
  }
  const [a, b] = ids;
  const inbound = {
    type: "whatsapp.inbound_message.received",
    whatsappInboundMessage: { id: uid, wamid: "wamid." + uid, from: customer, to: sender, type: "text",
      customerProfile: { name: "Prueba" }, text: { body: "Hola" }, sendTime: new Date().toISOString() },
  };
  const results = await Promise.all([webhook(inbound), webhook(inbound)]);
  assert.equal(results.filter(r => r.duplicate).length, 1);
  const list = (advisorId?: string) => getConversations(getConversationsSchema.parse({ channel: "WHATSAPP", search: "Prueba" }), { advisorId });
  const chat = (await list()).items.find(c => c.contact.externalId === customer)!;
  assert.equal(chat.unreadCount, 1);
  assert.equal(chat.replyPendingSince?.toISOString(), inbound.whatsappInboundMessage.sendTime);
  assert.equal(chat.botEnabled, false);
  assert.ok(chat.whatsappLastInboundAt);
  const id = chat.id;
  assert.ok((await list(b)).items.some(c => c.id === id));
  await claimConversation(id, a);
  assert.equal((await list(a)).items.find(row => row.id === id)?.replyPendingSince?.toISOString(), inbound.whatsappInboundMessage.sendTime);
  assert.equal(await isAdvisorConversationAccessible(id, b), false);
  assert.ok(!(await list(b)).items.some(c => c.id === id));
  const outbound = (status: string, ref?: string) => webhook({ type: "whatsapp.message.updated",
    whatsappMessage: { from: sender, to: customer, type: "text", text: { body: "Respuesta" },
      status, pricingCategory: "service", pricingType: "free_customer_service", id: ref ? "local" : "console", wamid: ref ? "wamid.out" : "wamid.remote", externalId: ref } });
  let calls = 0;
  global.fetch = async (url, options) => {
    calls++;
    assert.equal(url, "https://api.ycloud.com/v2/whatsapp/messages/sendDirectly");
    const payload = JSON.parse(String(options?.body));
    assert.equal(payload.context.message_id, "wamid." + uid);
    assert.equal(payload.to, customer);
    await outbound("read", payload.externalId);
    return Response.json({ status: "accepted", wamid: "wamid.out", id: "local" });
  };
  const input = { content: "Respuesta", type: "TEXT" as const, requestId: randomUUID(), replyToMessageId: chat.lastMessage!.id };
  const send = (actor: string) => sendInternalMessage(id, input, actor);
  await assert.rejects(send(b));
  await Promise.all([send(a), send(a)]);
  assert.equal(calls, 1);
  assert.equal((await send(a)).status, "read");
  assert.equal((await list(a)).items.find(row => row.id === id)?.replyPendingSince, null);
  await outbound("delivered");
  await outbound("sent");
  await outbound("read");
  assert.equal((await whatsAppUsage())?.remaining, 998);
  assert.equal((await prisma.chatMessage.findUniqueOrThrow({ where: { externalMessageId: "wamid.remote" } })).status, "read");
  assert.equal(await prisma.chatMessage.count({ where: { conversationId: id } }), 3);
  await transferConversation(id, b, { id: a, isMessagingOwner: false });
  await assert.rejects(send(a));
  global.fetch = async () => { calls++; throw new Error("timeout"); };
  const media = { type: "DOCUMENT" as const, content: "Catálogo", mediaUrl: "/uploads/documents/test.pdf", requestId: randomUUID() };
  assert.equal((await sendInternalMessage(id, media, b)).status, "uncertain");
  assert.equal((await sendInternalMessage(id, media, b)).status, "uncertain");
  assert.equal(calls, 2);
  const admin = await prisma.user.create({ data: {
    name: "Admin", role: "ADMIN", email: "admin" + uid + "@example.invalid", passwordHash: "disabled",
  } });
  ids.push(admin.id);
  global.fetch = async () => Response.json({ id: randomUUID(), status: "accepted" });
  const shared = await sendInternalMessage(id, { ...input, requestId: randomUUID() }, admin.id,
    { admin: true });
  assert.equal(shared.status, "accepted");
  assert.equal((shared.metadata as {agentId:string}).agentId,admin.id);
  assert.equal((await prisma.conversation.findUniqueOrThrow({where:{id}})).assignedUserId,b);
  const followUp = await sendInternalMessage(id, { ...input, requestId: randomUUID(), content: "Seguimiento" }, b);
  assert.equal((followUp.metadata as {agentId:string}).agentId,b);
  await webhook({ ...inbound, whatsappInboundMessage: { ...inbound.whatsappInboundMessage, from: customers[1],
    wamid: "wamid.old", sendTime: new Date(Date.now() - 90_000_000).toISOString() } });
  const old = (await list()).items.find(c => c.contact.externalId === customers[1])!;
  await assert.rejects(sendInternalMessage(old.id, { ...input, requestId: randomUUID() }, admin.id, {admin:true}), /Toma/);
  await claimConversation(old.id, b);
  await assert.rejects(sendInternalMessage(old.id, { ...input, requestId: randomUUID() }, b), /24 horas/);
  assert.equal(calls, 2);
});
