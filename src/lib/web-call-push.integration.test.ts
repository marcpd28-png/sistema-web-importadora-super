import { registerTestContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { generateVAPIDKeys, generateRequestDetails } from "web-push";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { signal } from "./web-calls";
import { pushAdvisorMessage, pushCall, pushGateway, testDeviceAlert } from "./web-call-push";
import { claimConversation, sendInternalMessage } from "./messages-service";
import { GET, POST } from "../app/api/shop-assistant/call-alerts/route";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);

test("solo se admiten las pasarelas HTTPS de notificaciones", () => {
  for (const address of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/test"]) {
    assert.equal(pushGateway(address), true);
  }
  for (const address of ["http://fcm.googleapis.com/test", "https://localhost/foo", "https://127.0.0.1/test",
    "https://evilpush.apple.com/x", "https://push.apple.com.invalid/x", "https://a@fcm.googleapis.com/x", "https://fcm.googleapis.com:8000/x"]) {
    assert.equal(pushGateway(address), false);
  }
});

test("Web Push vincula cada dispositivo a un chat, cifra avisos y elimina suscripciones vencidas", { skip: !local }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "super-call-"));
  const old = process.env.WEB_PUSH_FILE;
  const file = path.join(dir, "key.json");
  process.env.WEB_PUSH_FILE = file;
  const keys = generateVAPIDKeys();
  await writeFile(file, JSON.stringify(keys), { mode: 0o600 });
  const session = randomUUID(), other = randomUUID(), binding = randomUUID(), agent = randomUUID(), tab = randomUUID();
  const { conversationId: chat, externalId } = webIdentity(session, "");
  t.after(async () => {
    if (old) process.env.WEB_PUSH_FILE = old;
    else delete process.env.WEB_PUSH_FILE;
    await unlink(file);
    await rmdir(dir);
    await prisma.webCallSubscription.deleteMany({ where: { binding } });
    await prisma.chatContact.deleteMany({ where: { externalId, channel: "WEB" } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: session } });
    await prisma.user.deleteMany({ where: { id: agent } });
    await prisma.$disconnect();
  });
  assert.deepEqual(await (await GET()).json(), { publicKey: keys.publicKey });
  const endpoint = "https://fcm.googleapis.com/fcm/send/" + randomUUID();
  const subscription = { endpoint, keys: {
    p256dh: createECDH("prime256v1").generateKeys("base64url"), auth: randomBytes(16).toString("base64url"),
  } };
  const request = (token: string, action = "enable", origin = "https://store.test", choices = {}) =>
    POST(new Request("https://store.test/call-alerts", { method: "POST",
      headers: { host: "store.test", origin, "x-web-session": token, "content-type": "application/json" },
      body: JSON.stringify({ action, binding, subscription, ...choices }),
    }));
  assert.equal((await request(session, "enable", "https://other.test")).status, 403);
  assert.equal((await request("invalid")).status, 403);
  assert.equal((await request(other)).status, 200);
  assert.equal((await request(session)).status, 200);
  await request(other, "disable");
  const devices = () => prisma.webCallSubscription.findMany({ where: { binding } });
  assert.equal((await devices()).length, 1);
  assert.equal((await devices())[0].conversationId, chat);
  await prisma.user.create({ data: { id: agent, role: "ASESOR", name: "Test", email: agent + "@example.invalid", passwordHash: "disabled" } });
  const { createShopAssistantLog } = await import("./shop-assistant-log");
  await registerTestContact(session);
  await createShopAssistantLog({ sessionId: session, userMessage: "Asesor", finalReply: "En cola", intent: "web-advisor" });
  await claimConversation(chat, agent);
  // A pre-upgrade registration still receives calls only.
  assert.equal((await devices())[0].messages, false);
  assert.ok((await devices())[0].expiresAt.getTime() <= Date.now() + 86400000);
  assert.equal((await request(session, "enable", "https://store.test", { days: 31 })).status, 400);
  const text = { type: "TEXT" as const, content: "Información privada del pedido", requestId: randomUUID() };
  const scheduled: string[] = [];
  const send = () => sendInternalMessage(chat, text, agent, {
    onWebMessageSent: id => { scheduled.push(id); },
  });
  await send();
  await send();
  assert.equal(scheduled.length, 1);
  let alerts = 0;
  const notify = () => pushAdvisorMessage(chat, scheduled[0], async (device, payload, options) => {
    const message = JSON.parse(String(payload));
    assert.deepEqual(Object.keys(message).sort(), ["binding", "kind", "until"]);
    assert.equal(message.kind, "message");
    assert.equal(message.binding, binding);
    assert.equal(options?.topic, "incoming-store-message");
    assert.ok((options?.TTL || 0) > 0 && (options?.TTL || 0) <= 86400);
    const encrypted = generateRequestDetails(device, String(payload), options);
    assert.ok(encrypted.body && !encrypted.body.includes(binding));
    alerts++;
    return { statusCode: 201, body: "", headers: {} };
  });
  await notify();
  assert.equal(alerts, 0);
  await request(session, "enable", "https://store.test", { messages: true, calls: false });
  const testId = randomUUID();
  const probe = { action: "test" as const, binding, testId, endpoint };
  let probes = 0;
  const testDelivery = async (device: { endpoint: string }, payload?: string | Buffer | null) => {
    const notification = JSON.parse(String(payload));
    assert.equal(device.endpoint, endpoint);
    assert.deepEqual(Object.keys(notification).sort(), ["binding", "kind", "testId", "until"]);
    assert.equal(notification.kind, "test");
    assert.equal(notification.testId, testId);
    probes++;
    return { statusCode: 201, body: "", headers: {} };
  };
  assert.equal(await testDeviceAlert(other, probe, testDelivery), "missing");
  assert.equal(await testDeviceAlert(session, { ...probe, binding: randomUUID() }, testDelivery), "missing");
  assert.equal(await testDeviceAlert(session, { ...probe, endpoint: endpoint + "x" }, testDelivery), "missing");
  assert.equal(probes, 0);
  assert.equal(await testDeviceAlert(session, probe, testDelivery), "accepted");
  assert.equal(probes, 1);
  assert.equal(await testDeviceAlert(session, probe, async () => { throw { statusCode: 503 }; }), "failed");
  for (const statusCode of [401, 403, 429]) {
    assert.equal(await testDeviceAlert(session, probe, async () => { throw { statusCode }; }),
      statusCode === 429 ? "limited" : "unauthorized");
    assert.equal((await devices()).length, 1);
  }
  await notify();
  assert.equal(alerts, 1);
  for (const messageType of ["IMAGE", "AUDIO", "VIDEO", "DOCUMENT"] as const) {
    const attachment = await prisma.chatMessage.create({ data: {
      conversationId: chat, direction: "OUTBOUND", senderType: "AGENT", status: "sent",
      messageType, content: "Adjunto privado", mediaUrl: "/private/example",
    } });
    let delivered = 0;
    const sendAttachmentAlert = () => pushAdvisorMessage(chat, attachment.id, async (_, payload) => {
      assert.deepEqual(Object.keys(JSON.parse(String(payload))).sort(), ["binding", "kind", "until"]);
      delivered++;
      return { statusCode: 201, body: "", headers: {} };
    });
    await sendAttachmentAlert();
    assert.equal(delivered, 1, messageType);
    await prisma.chatMessage.update({ where: { id: attachment.id }, data: { status: "failed" } });
    await sendAttachmentAlert();
    assert.equal(delivered, 1);
  }
  await pushAdvisorMessage(webIdentity(other, "").conversationId, scheduled[0], async () => { alerts++; throw new Error(); });
  assert.equal(alerts, 1);
  const call = await signal({ action: "dial", chat, video: true, tab }, { agent, name: "Rosa" });
  assert.ok("id" in call);
  let sent = 0;
  await pushCall(call.id, async () => { sent++; throw new Error(); });
  assert.equal(sent, 0);
  await request(session, "enable", "https://store.test", { messages: true, calls: true, days: 30 });
  const remaining = (await devices())[0].expiresAt.getTime() - Date.now();
  assert.ok(remaining > 29 * 86400000 && remaining <= 30 * 86400000);
  await pushCall(call.id, async (device, payload, options) => {
    const body = JSON.parse(String(payload));
    assert.deepEqual(Object.keys(body).sort(), ["binding", "id", "until", "video"]);
    assert.equal(body.binding, binding);
    assert.equal(body.video, true);
    assert.equal(options?.urgency, "high");
    assert.ok((options?.TTL || 0) <= 45);
    const encrypted = generateRequestDetails(device, String(payload), options);
    assert.ok(encrypted.body && !encrypted.body.includes(binding));
    sent++;
    return { statusCode: 201, body: "", headers: {} };
  });
  assert.equal(sent, 1);
  await prisma.webCallSubscription.updateMany({ where: { binding }, data: { expiresAt: new Date(0) } });
  assert.equal(await testDeviceAlert(session, probe, testDelivery), "missing");
  await notify();
  assert.equal(alerts, 1);
  await pushCall(call.id, async () => { sent++; throw new Error(); });
  assert.equal(sent, 1);
  await request(session);
  await pushCall(call.id, async () => { throw { statusCode: 410 }; });
  assert.equal((await devices()).length, 0);
  await request(session);
  await signal({ action: "end", id: call.id, tab }, { agent });
  await pushCall(call.id, async () => { sent++; throw new Error(); });
  assert.equal(sent, 1);
  await request(session, "disable");
  assert.equal((await devices()).length, 0);
  await notify();
  assert.equal(alerts, 1);
});
