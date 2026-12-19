import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { prisma } from "../prisma";
import { simulatorImageMatchFallbackText } from "../super-bot-simulator-image-match";
import { incidentId } from "./history";
import { confirmedCorrectionCode, decideCorrection, previewCorrection, reviewPhotoFailure, scanConversation } from "./service";

const db = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = db.hostname === "127.0.0.1" && db.searchParams.get("schema") === "correction_test";

test("aprendizaje supervisado con PostgreSQL y ChatbotX simulado", { skip: !isolated }, async () => {
  const seed = String(Date.now());
  const code = "DEMO" + seed;
  const original = { text: simulatorImageMatchFallbackText("unmatched"), meta: { intent: "image-match-unmatched" } };
  const saved = global.fetch;
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  const proxy = process.env.SOCIAL_INBOX_STORAGE_PROXY_URL;
  const storage = createServer((request, response) => {
    if (request.headers.host !== "filesystem:9000" || request.url !== "/chatbotx/public/ws/demo.png") {
      response.writeHead(404).end();
      return;
    }
    response.end(Buffer.from(picture.split(",")[1], "base64"));
  });
  process.env.SOCIAL_INBOX_API_TOKEN = "local-test";
  const picture = `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from(randomUUID())]).toString("base64")}`;
  const source = (n: number) => ({
    conversationId: seed + n, channel: "messenger" as const,
    imageMessageIds: ["photo"], attachmentCount: 1, imageDataUrl: picture,
  });
  const id = (n: number) => incidentId("messenger", seed + n, "photo");
  let updated = false;
  const product = await prisma.product.create({
    data: { name: "Modelo de prueba", code, slug: code.toLowerCase(), stockUnits: 4, unitPrice: 99 },
  });
  try {
    await new Promise<void>(resolve => storage.listen(0, "127.0.0.1", resolve));
    const address = storage.address();
    assert.ok(address && typeof address !== "string");
    process.env.SOCIAL_INBOX_STORAGE_PROXY_URL = `http://127.0.0.1:${address.port}`;
    global.fetch = async (url, init) => {
      assert.equal(init?.method, "GET");
      const request = new URL(String(url));
      const conversation = request.pathname.match(/\/conversations\/(\d+)/)![1];
      const n = Number(conversation.slice(seed.length));
      const row = (key: string, i: number, text: string, out = false) => ({
        id: key, text, contactInboxId: "1", createdAt: new Date(i * 1000).toISOString(),
        senderType: out ? "api" : "contact", messageType: out ? "outgoing" : "incoming",
      });
      if (!request.pathname.endsWith("/messages")) return Response.json({ data: {
        id: conversation, botEnabled: n !== 8, contactInboxes: [{ channel: "messenger", id: "1" }],
      } });
      const data = [
        row("1", 1, n >= 5 || n === 0 ? "Hola" : `Me interesa ${code}`),
        { ...row("photo", 2, "precio"), attachments: [{ id: "file", name: "foto.png", url: "http://filesystem:9000/chatbotx/public/ws/demo.png" }] },
      ];
      if ((updated && n === 1) || n === 5 || n === 0) data.push(row("3", 3, original.text, true), row("4", 4, code));
      return Response.json({ data, nextCursor: null });
    };
    assert.equal(await reviewPhotoFailure(source(1), original), original);
    const first = await previewCorrection(id(1));
    assert.match(first.preview, new RegExp(code));
    updated = true;
    await assert.rejects(decideCorrection(id(1), "accept", "a", first.revision), /Cambió el chat/);
    await decideCorrection(id(1), "reject", "a");
    assert.equal((await scanConversation("messenger", seed + "1")).found, 1);
    assert.equal((await prisma.superBotCorrection.findUniqueOrThrow({ where: { id: id(1) } })).status, "REJECTED");
    assert.equal(await reviewPhotoFailure(source(2), original), original);
    const { revision, preview } = await previewCorrection(id(2));
    const results = await Promise.allSettled(["a", "b"].map(user => decideCorrection(id(2), "accept", user, revision)));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal((await reviewPhotoFailure(source(3), original)).text, preview);
    assert.equal(await confirmedCorrectionCode("messenger", "sí", { role: "assistant", text: preview }), code);
    assert.equal(await confirmedCorrectionCode("tiktok", "sí", { role: "assistant", text: preview }), null);
    assert.equal(await confirmedCorrectionCode("messenger", "no", { role: "assistant", text: preview }), null);
    assert.equal(await confirmedCorrectionCode("messenger", "sí", { role: "user", text: preview }), null);
    await decideCorrection(id(2), "revoke", "a");
    assert.equal(await reviewPhotoFailure(source(4), original), original);
    assert.equal(await reviewPhotoFailure(source(5), original), original);
    const photo = await previewCorrection(id(5));
    assert.match(photo.rule, /mismo archivo/);
    assert.equal((await scanConversation("messenger", seed + "0")).found, 1);
    const archived = await previewCorrection(id(0));
    assert.equal(archived.preview, photo.preview);
    assert.doesNotMatch(JSON.stringify(archived), /filesystem|base64/);
    await decideCorrection(id(5), "accept", "a", photo.revision);
    assert.equal((await reviewPhotoFailure(source(6), original)).text, photo.preview);
    assert.equal(await reviewPhotoFailure({ ...source(7), imageDataUrl: "data:image/jpeg;base64,/9j/" }, original), original);
    assert.equal(await reviewPhotoFailure(source(8), original), original);
    await prisma.product.update({ where: { id: product.id }, data: { stockUnits: 0 } });
    assert.equal(await reviewPhotoFailure(source(9), original), original);
  } finally {
    storage.close();
    if (proxy === undefined) delete process.env.SOCIAL_INBOX_STORAGE_PROXY_URL;
    else process.env.SOCIAL_INBOX_STORAGE_PROXY_URL = proxy;
    global.fetch = saved;
    if (token === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN;
    else process.env.SOCIAL_INBOX_API_TOKEN = token;
    await prisma.superBotCorrection.deleteMany({ where: { id: { in: Array.from({ length: 10 }, (_, i) => id(i)) } } });
    await prisma.product.delete({ where: { id: product.id } });
  }
});
