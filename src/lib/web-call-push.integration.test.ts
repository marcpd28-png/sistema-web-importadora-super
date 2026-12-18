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
import { pushCall, pushGateway } from "./web-call-push";
import { claimConversation } from "./messages-service";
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
  const request = (token: string, action = "enable", origin = "https://store.test") =>
    POST(new Request("https://store.test/call-alerts", { method: "POST",
      headers: { host: "store.test", origin, "x-web-session": token, "content-type": "application/json" },
      body: JSON.stringify({ action, binding, subscription }),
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
  await createShopAssistantLog({ sessionId: session, userMessage: "Asesor", finalReply: "En cola", intent: "web-advisor" });
  await claimConversation(chat, agent);
  const call = await signal({ action: "dial", chat, video: true, tab }, { agent, name: "Rosa" });
  assert.ok("id" in call);
  let sent = 0;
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
});
