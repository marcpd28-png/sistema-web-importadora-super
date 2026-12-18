import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { claimDraft, queueDrafts, reviewThread, runDraft } from "./astra-review";
import { currentPolicy, revisions, savePolicy } from "./astra-policy-store";
import { defaults } from "./astra-policy";
import { draftServices } from "./whatsapp-draft";
import { currentOptions } from "./astra-catalog-retrieval";

const local = process.env.WEB_CHAT_TEST === "1" &&
  new URL(process.env.DATABASE_URL || "http://invalid").searchParams.get("schema") === "ycloud_test";

test("comparisons refresh in the original order, excluding unavailable and substituted rows", { skip: !local }, async t => {
  const ids = [randomUUID(), randomUUID()];
  t.after(async () => {
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  const items = ids.map((id, i) => ({ id, code: id, name: "Modelo " + i, slug: id, unitPrice: 55, stockUnits: 3 }));
  await prisma.product.createMany({ data: items });
  await prisma.product.update({ where: { id: ids[1] }, data: { unitPrice: 60 } });
  const cards = await currentOptions([items[1], items[0]]);
  assert.deepEqual(cards.map(c => c.id), [ids[1], ids[0]]);
  assert.equal(cards[0].unitPriceValue, 60);
  assert.equal((await currentOptions([{ ...items[0], code: ids[1] }])).length, 0);
  await prisma.product.update({ where: { id: ids[1] }, data: { stockUnits: 0 } });
  assert.equal((await currentOptions(items)).length, 1);
  await prisma.product.update({ where: { id: ids[0] }, data: { isVisible: false } });
  assert.equal((await currentOptions(items)).length, 0);
});

test("private drafts survive duplicate notifications and worker recovery, without sending", { skip: !local }, async t => {
  const { POST } = await import("../app/api/shop-assistant/route");
  const { GET } = await import("../app/api/shop-assistant/history/route");
  const sessionId = randomUUID();
  const { conversationId, externalId } = webIdentity(sessionId, "");
  const original = { ...draftServices };
  t.after(async () => {
    Object.assign(draftServices, original);
    await prisma.astraPolicy.deleteMany({ where: { channel: "WEB", authorId: sessionId } });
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
  assert.equal(saved.policyRevision, 0);
  assert.ok(saved.evidence);
  const policies = await Promise.all([1, 2].map(() => savePolicy("WEB", {
    ...defaults, rules: [{ phrase: "hola", reply: "Saludos desde la tienda" }],
  }, 0, sessionId)));
  assert.equal(policies.filter(Boolean).length, 1);
  assert.equal((await currentPolicy("WHATSAPP")).revision, 0);
  assert.deepEqual((await revisions("WEB")).map(v => v.revision), [1, 0]);
  const reset = () => prisma.astraDraft.updateMany({ where: { conversationId }, data: { state: "pending", dueAt: new Date(0) } });
  await reset();
  await runDraft(await claimDraft());
  const revised = await prisma.astraDraft.findFirstOrThrow({ where: { conversationId } });
  assert.equal(revised.policyRevision, 1);
  assert.equal(revised.text, "Saludos desde la tienda");
  assert.equal(calls, 1);
  assert.ok(await savePolicy("WEB", { ...defaults, enabled: false }, 1, sessionId));
  await reset();
  await runDraft(await claimDraft());
  const paused = await prisma.astraDraft.findFirstOrThrow({ where: { conversationId } });
  assert.equal(paused.state, "paused");
  assert.equal(paused.text, null);
  assert.equal(calls, 1);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId, direction: "OUTBOUND" } }), 0);
  const history = await GET(new Request("https://example.invalid/api/shop-assistant/history?sessionId=" + sessionId));
  assert.doesNotMatch(await history.text(), /Borrador privado/);
});
