import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { catalogPhotoUrls } from "./telegram-product-image";
import { turnDigest } from "./astra-conversation";
import { webIdentity } from "./web-inbox";
import { claimDraft, localSentPhotos, queueDrafts, reviewThread, runDraft } from "./astra-review";
import { draftResponse } from "./astra-review-request";
import { dispatchVerified } from "./astra-dispatch";
import { currentPolicy, revisions, savePolicy } from "./astra-policy-store";
import { defaults } from "./astra-policy";
import { draftServices } from "./whatsapp-draft";
import { currentOptions } from "./astra-catalog-retrieval";
import { renderBundle } from "./astra-bundle";
import type { Evidence } from "./astra-policy";

const local = process.env.WEB_CHAT_TEST === "1" &&
  new URL(process.env.DATABASE_URL || "http://invalid").searchParams.get("schema") === "ycloud_test";

test("Regenerar relee el chat tomado y mantiene privada la propuesta incluso tras un reinicio", { skip: !local }, async t => {
  const id = randomUUID();
  const viewer = { role: "ASESOR", userId: id };
  const target = { channel: "WEB", conversationId: id, messageId: randomUUID() } as const;
  const regenerate = { ...target, regenerate: true };
  const original = { ...draftServices };
  t.after(async () => {
    Object.assign(draftServices, original);
    await prisma.astraDraft.deleteMany({ where: { conversationId: id } });
    await prisma.chatContact.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id } });
    await prisma.$disconnect();
  });
  await prisma.user.create({ data: { id, name: "Prueba", email: id + "@example.invalid", passwordHash: "", role: "ASESOR" } });
  await prisma.chatContact.create({ data: { id, name: "Prueba", channel: "WEB",
    conversations: { create: { id, channel: "WEB" } } } });
  const inbound = { conversationId: id, direction: "INBOUND", senderType: "CUSTOMER" } as const;
  const now = Date.now();
  await prisma.chatMessage.createMany({ data: [
    ...Array.from({ length: 7 }, (_, i) => ({ ...inbound, content: "Consulta anterior", createdAt: new Date(now - 20000 + i) })),
    { ...inbound, content: "Busco un parlante", createdAt: new Date(now - 16000) },
    { conversationId: id, content: "¿Para la casa o el auto?", senderType: "AGENT", direction: "OUTBOUND", createdAt: new Date(now - 14000) },
    { ...inbound, id: target.messageId, content: "Para la casa", createdAt: new Date(now - 10000) },
  ] });
  draftServices.enabled = async () => true;
  draftServices.findFacts = async () => ({ text: "¿Cuál prefieres?" });
  let calls = 0;
  draftServices.compose = async input => {
    calls++;
    if (!input.style?.regenerate) return { text: "Primera propuesta" };
    assert.equal(input.message, "Para la casa");
    assert.deepEqual(input.recentMessages?.at(-1), { role: "assistant", text: "¿Para la casa o el auto?" });
    return { text: "¿Qué tamaño de parlante buscas para tu casa?" };
  };
  assert.equal((await draftResponse(regenerate, { ...viewer, role: "ADMIN" })).status, 404);
  await prisma.conversation.update({ where: { id }, data: { assignedUserId: id, botEnabled: false } });
  assert.equal((await draftResponse(regenerate, { ...viewer, userId: randomUUID() })).status, 404);
  assert.equal((await draftResponse(target, viewer)).status, 202);
  const privateFirst = await claimDraft();
  assert.equal(privateFirst.state,"manual-running");
  await runDraft(privateFirst);
  assert.equal((await (await draftResponse(target, viewer)).json()).text, "¿Qué tamaño de parlante buscas para tu casa?");
  assert.equal((await (await draftResponse({ ...target, retry: true }, viewer)).json()).text, "¿Qué tamaño de parlante buscas para tu casa?");
  assert.equal(calls, 1);
  const requests = await Promise.all([draftResponse(regenerate, viewer), draftResponse(regenerate, viewer)]);
  assert.deepEqual(requests.map(r => r.status), [202, 202]);
  const first = await claimDraft();
  assert.equal(first.state, "manual-running");
  assert.equal(await claimDraft(), undefined);
  assert.equal((await draftResponse(regenerate, viewer)).status, 202);
  await prisma.astraDraft.updateMany({ where: target, data: { dueAt: new Date(0) } });
  const recovered = await claimDraft();
  assert.equal(recovered.state, "manual-running");
  await runDraft(recovered);
  const saved = await prisma.astraDraft.findFirstOrThrow({ where: target });
  assert.equal(saved.state, "manual-ready");
  await dispatchVerified(saved);
  assert.equal(await prisma.astraDispatch.count({ where: target }), 0);
  assert.equal((await (await draftResponse(target, viewer)).json()).text, "¿Qué tamaño de parlante buscas para tu casa?");
  assert.equal(calls, 2);
  assert.equal(await claimDraft(), undefined);
  for (const state of ["review","manual-stale","failed","paused"]) {
    await prisma.astraDraft.updateMany({where:target,data:{state,attempts:4}});
    const blocked = await draftResponse(target,viewer);
    assert.ok(!blocked.ok && (await blocked.json()).error);
    assert.equal((await draftResponse(regenerate,viewer)).status,202);
    const retry = await claimDraft();
    assert.equal(retry.state,"manual-running");
    await runDraft(retry);
    assert.equal((await draftResponse(target,viewer)).status,200);
    assert.equal(await prisma.astraDispatch.count({where:target}),0);
  }
  assert.equal((await draftResponse(regenerate, viewer)).status, 202);
  const again = await claimDraft();
  assert.equal(again.attempts, 1);
  await prisma.chatMessage.create({ data: { ...inbound, content: "Mejor uno para el auto" } });
  await runDraft(again);
  assert.equal((await draftResponse(regenerate, viewer)).status, 409);
  const next = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId: id }, orderBy: { createdAt: "desc" } });
  const followUp = { ...target, messageId: next.id };
  await queueDrafts([{ ...followUp, receivedAt: next.createdAt }]);
  const automatic = await claimDraft();
  assert.equal(automatic.state, "running");
  assert.equal((await draftResponse({ ...followUp, regenerate: true }, viewer)).status, 202);
  assert.equal((await runDraft(automatic)).count, 0);
  assert.equal((await claimDraft()).state, "manual-running");
  await prisma.conversation.update({ where: { id }, data: { assignedUserId: null } });
  assert.equal((await draftResponse(followUp, viewer)).status, 404);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId: id, direction: "OUTBOUND" } }), 1);
  const chat = await prisma.conversation.findUniqueOrThrow({ where: { id } });
  assert.equal(chat.botEnabled, false);
  assert.equal(chat.assignedUserId, null);
});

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

test("the queue answers all pending questions from the store and refreshes a saved price without sending", {skip:!local}, async t => {
  const id = randomUUID();
  const channel = "WHATSAPP";
  const code = "QA-" + (100000 + Math.floor(Math.random() * 900000));
  const original = { ...draftServices };
  t.after(async () => {
    Object.assign(draftServices, original);
    await prisma.astraDraft.deleteMany({ where:{conversationId:id} });
    await prisma.chatContact.deleteMany({where:{id}});
    await prisma.product.deleteMany({where:{id}});
    await prisma.$disconnect();
  });
  await prisma.product.create({data:{id,code,name:"Producto de prueba",slug:id,unitPrice:65,
    wholesaleMinQty:3,wholesalePrice:55,stockUnits:12,isVisible:true}});
  await prisma.chatContact.create({data:{id,channel,name:"Pruebas",conversations:{create:{id,channel}}}});
  const messages = ["Quiero 3 unidades del " + code,"¿Hay stock?","¿Hacen envíos a Cusco?"].map((content,i)=>({
    id:randomUUID(),conversationId:id,content,direction:"INBOUND" as const,senderType:"CUSTOMER" as const,
    createdAt:new Date(Date.now()-3000+i*1000)
  }));
  await prisma.chatMessage.createMany({data:messages});
  const target = {channel,conversationId:id,messageId:messages[2].id,receivedAt:messages[2].createdAt} as const;
  const thread = await reviewThread(target,6);
  assert.deepEqual(thread?.map(t=>t.id),messages.map(m=>m.id).reverse());
  await prisma.chatContact.update({where:{id},data:{externalId:"SIMULATOR:"+id}});
  assert.equal(await reviewThread(target,6),null);
  await prisma.chatContact.update({where:{id},data:{externalId:id}});
  draftServices.enabled=async()=>true;
  draftServices.compose=async()=>assert.fail("no free-form commercial answer");
  await queueDrafts([target]);
  const job=await claimDraft();
  assert.equal(job.messageId,target.messageId);
  await runDraft(job);
  const saved=await prisma.astraDraft.findFirstOrThrow({where:{conversationId:id}});
  assert.equal(saved.state,"ready");
  assert.match(saved.text!,/165\.00/);
  assert.match(saved.text!,/12 unidades/);
  assert.match(saved.text!,/envíos/);
  const evidence = saved.evidence as Evidence;
  assert.ok(evidence.batchDigest);
  await prisma.product.update({where:{id},data:{wholesalePrice:50}});
  const preview=renderBundle(await currentOptions(evidence.products),evidence,defaults);
  assert.equal(preview.status,200);
  assert.match(preview.text,/150\.00/);
  assert.doesNotMatch(preview.text,/165\.00/);
  assert.equal(await prisma.chatMessage.count({where:{conversationId:id,direction:"OUTBOUND"}}),0);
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
  const firstTurn = (await reviewThread(target))![0];
  assert.equal(firstTurn.productContextCode, "T1");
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

  // Model a long batch of outgoing images, without contacting any channel.
  const last = randomUUID();
  const start = Date.now() + 10;
  const [sent, failed] = catalogPhotoUrls("PHOTO1", { localImageUrl: "/uploads/products/front.jpg",
    media: [{ type: "IMAGE", url: "/uploads/products/side.jpg" }] });
  await prisma.astraDraft.updateMany({ where: { conversationId, messageId: turn.id },
    data: { state: "ready", evidence: { shopping: { query: "ventiladores" }, turnDigest: turnDigest(firstTurn) } } });
  await prisma.chatMessage.createMany({ data: Array.from({ length: 110 }, (_, i) => ({
    conversationId, content: "Modelo del catálogo", messageType: "IMAGE" as const, direction: "OUTBOUND" as const,
    senderType: "AGENT" as const, createdAt: new Date(start + i),
    mediaUrl: i === 0 ? sent : failed, status: i === 0 ? "sent" : "failed",
  })) });
  await prisma.chatMessage.create({ data: { id: last, conversationId, content: "Para casa", direction: "INBOUND",
    senderType: "CUSTOMER", createdAt: new Date(start + 111) } });
  const proposed = { reason: "", history: 1, writer: "", products: [
    { code: "PHOTO1", name: "Test", price: "S/ 15", photo: sent, extraPhotos: [failed] },
  ] };
  assert.equal((await localSentPhotos(target)).filter(proposed).products[0].photo, failed);
  assert.equal((await localSentPhotos({ ...target, conversationId: randomUUID() })).filter(proposed).products[0].photo, sent);
  assert.equal((await localSentPhotos({ ...target, channel: "WHATSAPP" })).filter(proposed).products[0].photo, sent);
  const remembered = await reviewThread({ ...target, messageId: last }, 6);
  assert.equal(remembered?.at(-1)?.shopping?.query, "ventiladores");
  assert.equal(remembered?.[0].id, last);
  assert.equal((await reviewThread({ ...target, messageId: last }, 0))?.some(t => t.id === turn.id), false);
  await prisma.chatMessage.update({ where: { id: turn.id }, data: { content: "Consulta editada" } });
  assert.equal((await reviewThread({ ...target, messageId: last }, 6))?.at(-1)?.shopping, undefined);
});
