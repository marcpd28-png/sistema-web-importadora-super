import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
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
