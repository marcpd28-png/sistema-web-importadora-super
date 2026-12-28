import { registerTestContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { readWebAgents, subscribeWebChat, webChatState, webMode } from "./web-chat";
import {
  claimConversation, isAdvisorConversationAccessible, releaseWebChat, sendInternalMessage, transferConversation,
} from "./messages-service";

// Use a disposable local database with the current schema.
// WEB_CHAT_TEST=1 NODE_PATH=node_modules/next/dist/compiled node --conditions=react-server --import tsx --test src/lib/web-chat.integration.test.ts
const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);

test("el cliente puede citar texto y fotos entregados solo en su propio chat", { skip: !local }, async t => {
  const { POST } = await import("../app/api/shop-assistant/route");
  const { GET } = await import("../app/api/shop-assistant/history/route");
  const { createShopAssistantLog } = await import("./shop-assistant-log");
  const sessionId = randomUUID();
  const { conversationId, externalId } = webIdentity(sessionId, "");
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { channel: "WEB", externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.$disconnect();
  });
  await registerTestContact(sessionId);
  await createShopAssistantLog({ sessionId, userMessage: "Hola" });
  const text = randomUUID(), photo = "astra-" + randomUUID(), hidden = randomUUID();
  const outgoing = { conversationId, direction: "OUTBOUND" as const, status: "sent", senderType: "AGENT" as const };
  await prisma.chatMessage.createMany({ data: [
    { ...outgoing, id: text, content: "Tenemos dos colores." },
    { ...outgoing, id: photo, content: "", messageType: "IMAGE", senderType: "BOT", status: "read",
      mediaUrl: "/api/telegram/product-image/ABC123" },
    { ...outgoing, id: hidden, status: "deleted", content: "Oculto" },
  ] });
  const send = (id: string, session = sessionId, message = "¿En azul?") => POST(new Request("http://localhost/api/shop-assistant", {
    method: "POST", body: JSON.stringify({ message, presentation: "web-carousel", context: { sessionId: session },
      replyToMessageId: id, replyTo: { content: "Texto inventado" } }),
  }));
  assert.equal((await send(text, randomUUID())).status, 409);
  assert.equal((await send(hidden)).status, 409);
  const own = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId, direction: "INBOUND" } });
  assert.equal((await send(own.id)).status, 409);
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId, intent: { not: "web-contact" } } }), 1);
  for (const [id, content, senderType, question] of [
    [text, "Tenemos dos colores.", "AGENT", "¿En azul?"], [photo, "Imagen · ABC123", "BOT", "¿Y este?"],
  ]) {
    assert.equal((await send(id, sessionId, question)).status, 200);
    const incoming = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId, content: question } });
    const replyTo = { id, content, senderType };
    assert.deepEqual(incoming.metadata, { replyTo });
    const history = await GET(new Request("http://localhost/api/shop-assistant/history", { headers: { "x-web-session": sessionId } }));
    const { messages } = await history.json();
    assert.deepEqual(messages.find((m: {text:string}) => m.text === question)?.replyTo, replyTo);
  }
});

test("web never auto-replies, including after agent transfer and release", { skip: !local }, async t => {
  const { createShopAssistantLog } = await import("./shop-assistant-log");
  const sessionId = randomUUID();
  const { conversationId: id, externalId } = webIdentity(sessionId, "");
  const users = [randomUUID(), randomUUID()];
  const code = "P" + randomUUID();
  let changes = 0;
  const unsubscribe = subscribeWebChat(id, () => changes++);
  t.after(async () => {
    unsubscribe();
    await prisma.chatContact.deleteMany({ where: { channel: "WEB", externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.product.deleteMany({ where: { code } });
    await prisma.$disconnect();
  });
  for (const uid of users) await prisma.user.create({ data: {
    id: uid, role: "ASESOR", name: "Test", email: uid + "@example.invalid", passwordHash: "disabled",
  } });
  const [a, b] = users;
  await registerTestContact(sessionId);
  assert.equal((await createShopAssistantLog({ sessionId, userMessage: "Hola", finalReply: "Hola" })).answered, false);
  assert.equal(await isAdvisorConversationAccessible(id, a), true);
  const inFlight = { sessionId, userMessage: "¿Cuánto cuestan tres?", finalReply: "respuesta desactualizada" };
  await createShopAssistantLog({ sessionId, userMessage: "Asesor", finalReply: "En cola", intent: "web-advisor" });
  assert.equal(webMode(await webChatState(sessionId)), "waiting");
  assert.equal(await isAdvisorConversationAccessible(id, a), true);
  const send = (uid: string, requestId = randomUUID()) =>
    sendInternalMessage(id, { type: "TEXT", requestId, content: "Hola desde la tienda" }, uid);
  await assert.rejects(send(a));
  const claims = await Promise.allSettled(users.map(uid => claimConversation(id, uid)));
  assert.equal(claims.filter(r => r.status === "fulfilled").length, 1);
  const owner = claims[0].status === "fulfilled" ? a : b;
  const other = owner === b ? a : b;
  assert.equal((await createShopAssistantLog(inFlight)).answered, false);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId: id, content: inFlight.finalReply } }), 0);
  assert.equal(await isAdvisorConversationAccessible(id, other), false);
  await assert.rejects(send(other));
  await assert.rejects(releaseWebChat(id, other));
  const key = randomUUID();
  assert.equal((await send(owner, key)).id, (await send(owner, key)).id);
  const history = await readWebAgents(sessionId);
  assert.equal(history.length, 1);
  assert.equal(JSON.stringify(history).includes(owner), false);
  assert.equal((await readWebAgents(randomUUID())).length, 0);
  const photo = "/api/telegram/product-image/" + code;
  const image = { type: "IMAGE" as const, mediaUrl: photo, content: "¿Este es el producto que buscas?\nProducto de prueba", requestId: randomUUID() };
  await assert.rejects(sendInternalMessage(id, image, owner), /disponibles/);
  await prisma.product.create({ data: {
    code, slug: code, name: "Producto de prueba", unitPrice: 1, stockUnits: 2, localImageUrl: "/uploads/products/sample.webp",
  } });
  await assert.rejects(sendInternalMessage(id, image, other));
  const sentPhoto = await sendInternalMessage(id, image, owner);
  assert.equal((await sendInternalMessage(id, image, owner)).id, sentPhoto.id);
  await assert.rejects(sendInternalMessage(id, { ...image, mediaUrl: photo + "2" }, owner), /ya se procesó/);
  const refreshed = await readWebAgents(sessionId);
  assert.equal(refreshed.length, 2);
  const received = refreshed.find(m => m.id === sentPhoto.id);
  assert.equal(received?.catalogPhoto, photo);
  assert.equal(received?.text, image.content);
  const catalogImage = { ...image, content: "", requestId: randomUUID() };
  const photoOnly = await sendInternalMessage(id, catalogImage, owner);
  assert.equal(photoOnly.content, "");
  assert.equal((await sendInternalMessage(id, catalogImage, owner)).id, photoOnly.id);
  const legacy = await sendInternalMessage(id, { ...image, requestId: randomUUID(),
    content: `Producto de prueba (${code})\nS/ 5200.00 por unidad. Desde 3 unidades, S/ 4999.00 c/u.` }, owner);
  const photos = await readWebAgents(sessionId);
  for (const sent of [photoOnly, legacy]) {
    const attachment = photos.find(message => message.id === sent.id);
    assert.equal(attachment?.catalogPhoto, photo);
    assert.equal(attachment?.text, "");
    assert.equal(attachment?.advisorPhotoOnly, true);
  }
  assert.ok(!photos.find(message => message.id === sentPhoto.id)?.advisorPhotoOnly);
  await assert.rejects(sendInternalMessage(id, { requestId: randomUUID(), type: "TEXT", content: " " }, owner));
  await assert.rejects(sendInternalMessage(id, { requestId: randomUUID(), type: "IMAGE", content: "" }, owner));
  await prisma.product.update({ where: { code }, data: { stockUnits: 0 } });
  await assert.rejects(sendInternalMessage(id, { ...image, requestId: randomUUID() }, owner), /disponibles/);
  await transferConversation(id, other, { id: owner, isMessagingOwner: false });
  await assert.rejects(send(owner));
  await send(other);
  await releaseWebChat(id, other);
  assert.equal(webMode(await webChatState(sessionId)), "waiting");
  await assert.rejects(send(other));
  assert.equal((await createShopAssistantLog({ sessionId, userMessage: "Hola", finalReply: "De vuelta" })).answered, false);
  assert.equal(await isAdvisorConversationAccessible(id, a), true);
  assert.ok(changes >= 6);
});

test("Messenger solicita los datos hasta que el contacto se guarda, incluso con historial paginado", { skip: !local }, async t => {
  const { GET } = await import("../app/api/shop-assistant/history/route");
  const { POST } = await import("../app/api/shop-assistant/contact/route");
  const sessionId = randomUUID();
  const { code, externalId } = webIdentity(sessionId, "");
  const contactKey = { channel: "WEB" as const, externalId };
  const origin = "http://localhost";
  const historyUrl = origin + "/api/shop-assistant/history";
  const fetchHistory = async () => (await GET(new Request(historyUrl, { headers: { "x-web-session": sessionId } }))).json();

  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: contactKey });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.$disconnect();
  });

  assert.equal((await fetchHistory()).needsMessengerContact, false);
  await prisma.shopAssistantLog.create({ data: {
    id: "messenger-" + randomUUID(), sessionId, userMessage: "Métodos de envío", intent: "messenger-continuation",
  } });
  assert.equal((await fetchHistory()).needsMessengerContact, true);
  const laterMessage = { sessionId, createdAt: new Date(Date.now() + 60_000), userMessage: "Consulta de prueba" };
  await prisma.shopAssistantLog.createMany({ data: Array.from({ length: 81 }, () => laterMessage) });
  const before = await fetchHistory();
  assert.ok(before.older);
  assert.equal(before.hasContact, false);
  assert.equal(before.needsMessengerContact, true);

  const response = await POST(new Request(origin + "/api/shop-assistant/contact", {
    method: "POST", headers: { origin, host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ sessionId, contact: { name: "Visitante de prueba", phone: "912 000 001", location: "Los Olivos" } }),
  }));
  assert.equal(response.status, 200);
  const after = await fetchHistory();
  assert.equal(after.hasContact, true);
  assert.equal(after.needsMessengerContact, false);
  assert.equal(after.firstName, "Visitante");
  const saved = await prisma.chatContact.findUniqueOrThrow({ where: { channel_externalId: contactKey } });
  assert.equal(saved.name, "Visitante de prueba · " + code);
  assert.equal(saved.phone, "+51912000001");
  assert.equal(saved.location, "Los Olivos");
});
