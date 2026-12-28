import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { POST } from "./route";

const secret = "test-only-secret";

function webhook(body: string, age = 0, sign = true) {
  const timestamp = Math.floor(Date.now() / 1000) - age;
  const hash = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
  const headers = new Headers();
  if (sign) headers.set("YCloud-Signature", "t=" + timestamp + ",s=invalid,s=" + hash);
  return new Request("https://example.invalid/api/webhook/ycloud", { method: "POST", body, headers });
}

test("solo procesa eventos firmados, recientes y del número configurado", async () => {
  process.env.YCLOUD_WEBHOOK_SECRET = secret;
  process.env.YCLOUD_WHATSAPP_FROM = "+15550001111";
  assert.equal((await POST(webhook("{}", 0, false))).status, 401);
  assert.equal((await POST(webhook("{}", 320))).status, 401);
  assert.equal((await POST(webhook(" ".repeat(512001)))).status, 413);
  assert.equal((await POST(webhook("{"))).status, 400);
  const signed = webhook("{}");
  const tampered = new Request(signed.url, { headers: signed.headers, method: "POST", body: "{ }" });
  assert.equal((await POST(tampered)).status, 401);
  const result = await POST(webhook(JSON.stringify({
    type: "whatsapp.inbound_message.received",
    whatsappInboundMessage: { from: "+15550001112", to: "+15550001113", id: "other" },
  })));
  assert.deepEqual(await result.json(), { received: true, processed: false });
  delete process.env.YCLOUD_WEBHOOK_SECRET;
  assert.equal((await POST(webhook("{}"))).status, 503);
});

if (process.env.WEB_HISTORY_TEST === "1") test("recuperación privada con WhatsApp firmado y dos navegadores", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/web_history_test");
  const { prisma } = await import("@/lib/prisma");
  const { webIdentity } = await import("@/lib/web-inbox");
  const { POST: requestHistory } = await import("../../shop-assistant/history/route");
  process.env.YCLOUD_WEBHOOK_SECRET = secret;
  process.env.AUTH_SECRET = "isolated-local-history-test";
  const store = process.env.YCLOUD_WHATSAPP_FROM = "+15550001111";
  const phone = "+51900000001", other = "+51900000002";
  const original = crypto.randomUUID(), guest = crypto.randomUUID();
  const { externalId, conversationId } = webIdentity(original, "");
  const contact = await prisma.chatContact.create({ data: { externalId, channel: "WEB", name: "Test", phone,
    conversations: { create: { id: conversationId, channel: "WEB", webInboxPhone: phone } } } });
  await prisma.shopAssistantLog.create({ data: { sessionId: original, intent: "web-contact", userMessage: "test" } });
  const send = (data: object, session = guest, origin = "https://example.invalid") =>
    requestHistory(new Request("https://example.invalid/api/shop-assistant/history", {
      method: "POST", headers: { origin, host: "example.invalid", "content-type": "application/json", "x-web-session": session },
      body: JSON.stringify(data),
    }));
  const link = { action: "link", phone: "900 000 001" };
  const recover = { action: "recover", phone };
  const check = (browser: string) => send({ action: "check", browser });
  function confirm(url: string, from = phone, sign = true) {
    const body = new URL(url).searchParams.get("text");
    return POST(webhook(JSON.stringify({ type: "whatsapp.inbound_message.received",
      whatsappInboundMessage: { type: "text", from, to: store, id: crypto.randomUUID(), text: { body } } }), 0, sign));
  }
  try {
    assert.equal((await send(link, original, "https://other.invalid")).status, 403);
    assert.equal((await send(link)).status, 400);
    const before = await (await send(recover)).json();
    assert.equal((await check(before.browser)).status, 202);
    await confirm(before.url);
    assert.equal((await check(before.browser)).status, 404);
    const start = await (await send(link, original)).json();
    assert.ok(!start.url.includes(start.browser) && !start.url.includes(original));
    assert.equal((await confirm(start.url, phone, false)).status, 401);
    await confirm(start.url, other);
    assert.equal((await check(start.browser)).status, 202);
    await confirm(start.url);
    // The tab could be closed. Confirmation alone must persist the binding.
    assert.equal((await prisma.webHistoryBinding.count({ where: { conversationId: webIdentity(original, "").conversationId } })), 1);
    assert.deepEqual(await (await send(link, original)).json(), {linked:true});
    assert.deepEqual(await (await check(start.browser)).json(), { linked: true });
    const login = await (await send(recover)).json();
    await confirm(start.url);
    assert.equal((await check(login.browser)).status, 202);
    await confirm(login.url);
    assert.deepEqual(await (await check(login.browser)).json(), { sessionId: original });
    assert.equal((await check(login.browser)).status, 410);
    // A normal registration has a private contact log but no pre-existing WhatsApp link.
    const { webContactLogId } = await import("@/lib/web-inbox");
    await prisma.webHistoryBinding.deleteMany({ where: { conversationId } });
    await prisma.shopAssistantLog.create({ data: {
      id: webContactLogId(conversationId), sessionId: original, intent: "web-contact", userMessage: "",
    } });
    const recoverRegistered = await (await send({ action: "recover", phone: "900 000 001" })).json();
    assert.equal((await confirm(recoverRegistered.url, phone, false)).status, 401);
    await confirm(recoverRegistered.url, other);
    assert.equal((await check(recoverRegistered.browser)).status, 202);
    await confirm(recoverRegistered.url);
    const attempts = await Promise.all([check(recoverRegistered.browser), check(recoverRegistered.browser)]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 410]);
    assert.deepEqual(await attempts.find(r => r.ok)!.json(), { sessionId: original });
    assert.equal(await prisma.webHistoryBinding.count({ where: { conversationId } }), 1);
    const expired = await (await send(recover)).json();
    await prisma.webHistoryCheck.update({
      where: { browserHash: createHash("sha256").update(expired.browser).digest("hex") }, data: { expiresAt: new Date(0) },
    });
    await confirm(expired.url);
    assert.equal((await check(expired.browser)).status, 410);
    const changed = await (await send(recover)).json();
    await confirm(changed.url);
    await prisma.chatContact.update({ where: { id: contact.id }, data: { phone: other } });
    assert.equal((await check(changed.browser)).status, 404);
    assert.equal(await prisma.chatMessage.count({ where: { content: { contains: new URL(login.url).searchParams.get("text")! } } }), 0);
  } finally {
    await prisma.webHistoryBinding.deleteMany({ where: { conversationId: webIdentity(original, "").conversationId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: original } });
    await prisma.chatContact.delete({ where: { id: contact.id } });
    await prisma.$disconnect();
  }
});
