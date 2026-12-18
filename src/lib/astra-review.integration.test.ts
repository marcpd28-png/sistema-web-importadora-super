import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { claimDraft, queueDrafts, reviewThread, runDraft } from "./astra-review";
import { draftServices } from "./whatsapp-draft";

const local = process.env.WEB_CHAT_TEST === "1" &&
  new URL(process.env.DATABASE_URL || "http://invalid").searchParams.get("schema") === "ycloud_test";

test("private drafts survive duplicate notifications and worker recovery, without sending", { skip: !local }, async t => {
  const { POST } = await import("../app/api/shop-assistant/route");
  const { GET } = await import("../app/api/shop-assistant/history/route");
  const sessionId = randomUUID();
  const { conversationId, externalId } = webIdentity(sessionId, "");
  const original = { ...draftServices };
  t.after(async () => {
    Object.assign(draftServices, original);
    await prisma.astraDraft.deleteMany({ where: { conversationId } });
    await prisma.chatContact.deleteMany({ where: { externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.$disconnect();
  });
  const response = await POST(new Request("https://example.invalid/api/shop-assistant", {
    method: "POST", body: JSON.stringify({ message: "Hola", context: { sessionId }, productContextCode: "T1" }),
  }));
  assert.equal((await response.json()).text, "");
  const turn = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId } });
  const target = { channel: "WEB" as const, conversationId, messageId: turn.id, receivedAt: turn.createdAt };
  assert.equal((await reviewThread(target))?.[0].productContextCode, "T1");
  await Promise.all([queueDrafts([target]), queueDrafts([target])]);
  let calls = 0;
  draftServices.enabled = async () => true;
  draftServices.findFacts = async () => ({ text: "¿Qué necesitas?" });
  draftServices.compose = async () => { calls++; return { text: "Borrador privado" }; };
  const jobs = (await Promise.all([claimDraft(), claimDraft()])).filter(Boolean);
  assert.equal(jobs.length, 1);
  await prisma.astraDraft.updateMany({ where: { conversationId }, data: { dueAt: new Date(0) } });
  const reclaimed = await claimDraft();
  assert.equal(reclaimed.attempts, 2);
  await runDraft(reclaimed);
  await queueDrafts([target]);
  assert.equal(await claimDraft(), undefined);
  assert.equal(calls, 1);
  const saved = await prisma.astraDraft.findFirstOrThrow({ where: { conversationId } });
  assert.equal(saved.state, "ready");
  assert.equal(saved.text, "Borrador privado");
  assert.equal(await prisma.chatMessage.count({ where: { conversationId, direction: "OUTBOUND" } }), 0);
  const history = await GET(new Request("https://example.invalid/api/shop-assistant/history?sessionId=" + sessionId));
  assert.doesNotMatch(await history.text(), /Borrador privado/);
});
