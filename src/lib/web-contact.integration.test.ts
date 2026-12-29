import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { POST as save } from "../app/api/shop-assistant/contact/route";
import { GET as history } from "../app/api/shop-assistant/history/route";
import { POST as ask } from "../app/api/shop-assistant/route";
import { getConversations, updateConversation } from "./messages-service";
import { prisma } from "./prisma";
import { requireWebSession } from "./web-chat";
import { webIdentity } from "./web-inbox";
import { testWebContact } from "./web-contact.fixture";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);
const origin = "http://localhost";
const post = (body: unknown) => new Request(origin, {
  method: "POST", headers: { origin, host: "localhost", "content-type": "application/json" },
  body: JSON.stringify(body),
});
const read = async (sessionId: string) => (await history(new Request(origin, { headers: { "x-web-session": sessionId } }))).json();

test("las altas privadas no cambian de chat ni confunden a homónimos", { skip: !local }, async t => {
  const sessions = [randomUUID(), randomUUID(), randomUUID()];
  const name = "Prueba " + randomUUID().slice(0, 8);
  const { phone } = testWebContact(sessions[0]);
  const keys = sessions.map(id => webIdentity(id, ""));
  const ids = keys.map(k => k.conversationId);
  const query = { channel: "WEB" as const, search: name, includeTotal: true, page: 1, limit: 10 };
  const submit = (i: number, number = phone) => save(post({ sessionId: sessions[i], contact: { name, phone: number } }));
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId: { in: keys.map(k => k.externalId) } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: sessions } } });
    await prisma.$disconnect();
  });

  assert.equal((await save(post({ sessionId: sessions[0], contact: { name } }))).status, 400);
  for (const message of ["Hola", "Envíos y pagos"]) {
    assert.equal((await ask(post({ message, context: { sessionId: sessions[0] }, presentation: "web-carousel" }))).status, 409);
  }
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId: sessions[0] } }), 0);
  const first = await Promise.all([submit(0, phone.slice(3)), submit(1, phone.slice(1))]);
  assert.deepEqual(first.map(r => r.status).sort(), [200, 409]);
  const owner = first.findIndex(r => r.ok), other = 1 - owner;
  const conflict = await first[other].json();
  assert.deepEqual(Object.keys(conflict), ["error"]);
  assert.match(conflict.error, /navegador/);
  assert.doesNotMatch(conflict.error, /WhatsApp|wa\.me/i);
  assert.equal((await read(sessions[other])).hasContact, false);
  assert.equal((await read(sessions[owner])).hasContact, true);
  assert.equal((await getConversations(query)).total, 1);
  const welcome = "¡Hola, Prueba! ¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?";
  for (const response of await Promise.all([submit(owner), submit(owner)])) assert.ok(response.ok);
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId: { in: sessions }, intent: "web-contact" } }), 1);
  assert.deepEqual((await read(sessions[owner])).messages.map((m: { text: string }) => m.text), [welcome]);
  assert.equal((await getConversations(query)).items[0].lastMessage?.content, welcome);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId: ids[owner], direction: "INBOUND" } }), 0);
  assert.equal((await ask(post({ message: "Consulta privada", context: { sessionId: sessions[owner] } }))).status, 200);
  assert.deepEqual((await read(sessions[other])).messages, []);
  assert.equal((await submit(other, testWebContact(sessions[1]).phone)).status, 200);
  assert.equal((await submit(other)).status, 409);
  assert.equal((await getConversations(query)).total, 2);
  await assert.rejects(updateConversation(ids[owner], { contactName: "Chat Web" }), /nombre/);

  // A previous Messenger contact event with no phone cannot bypass the new form.
  await prisma.conversation.create({ data: { id: ids[2], channel: "WEB", contact: {
    create: { channel: "WEB", externalId: keys[2].externalId, name: name + " · " + keys[2].code },
  } } });
  await prisma.shopAssistantLog.create({ data: { sessionId: sessions[2], userMessage: "Compartí mis datos de contacto.", intent: "web-contact" } });
  assert.equal((await read(sessions[2])).hasContact, false);
  assert.deepEqual((await read(sessions[2])).messages, []);
  await assert.rejects(requireWebSession(ids[2]), /sesión web/);
  assert.equal((await getConversations(query)).total, 2);
  assert.equal((await getConversations({ ...query, webArchive: true })).total, 1);
  const linked = await getConversations({ ...query, channel: "WEB", openConversationId: ids[2] });
  assert.equal(linked.total, 2);
  assert.equal(linked.openConversation?.id, ids[2]);
  assert.equal(linked.openConversation?.webInboxPhone, null);
  assert.equal((await submit(2, testWebContact(sessions[2]).phone)).status, 200);
  assert.equal((await read(sessions[2])).hasContact, true);
  await requireWebSession(ids[2]);
  assert.equal((await getConversations(query)).total, 3);
  assert.equal((await getConversations({ ...query, webArchive: true })).total, 0);
});

test("otro navegador recupera el mismo historial por celular aunque cambie el nombre", { skip: !local }, async t => {
  const id = randomUUID(), next = randomUUID();
  const contact = { ...testWebContact(id), name: "Original JJ SAC", location: "Lima" };
  const { conversationId, externalId } = webIdentity(id, "");
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: [id, next] } } });
    await prisma.$disconnect();
  });
  const first = await save(post({ sessionId: id, contact, remember: true }));
  assert.equal(first.status, 200);
  const cookie = first.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=strict/i);
  assert.ok(!cookie.includes(contact.phone));
  const createdAt = new Date(Date.now() - 60_000);
  const photo = "photo-" + "a".repeat(64);
  await prisma.shopAssistantLog.create({ data: {
    id: photo, sessionId: id, userMessage: "Foto de referencia", intent: "web-photo", createdAt,
  } });
  const outbound = { conversationId, senderType: "AGENT" as const, status: "read", direction: "OUTBOUND" as const };
  await prisma.chatMessage.create({ data: {
    ...outbound, messageType: "DOCUMENT", mediaUrl: "/api/admin/quotes/qa/document",
    metadata: { quoteNumber: "COT-QA" }, content: "Cotización", createdAt,
  } });
  await prisma.chatMessage.createMany({ data: Array.from({ length: 85 }, (_, i) => ({
    ...outbound, content: "Respuesta " + i,
  })) });
  await prisma.shopAssistantLog.createMany({ data: Array.from({ length: 85 }, (_, i) => ({
    sessionId: id, userMessage: "Pregunta " + i,
  })) });
  const retry = () => post({ sessionId: next,
    contact: { name: "Otro nombre", phone: contact.phone.slice(3), location: "Otro distrito" }, remember: true });
  const laptop = await save(retry());
  assert.equal(laptop.status, 200);
  assert.match(laptop.headers.get("set-cookie")!, /HttpOnly/i);
  const laptopSession = (await laptop.json()).resumedSession;
  assert.equal(laptopSession, id);
  const incognito = await save(post({ sessionId: randomUUID(), remember: true,
    contact: { name: "Original", phone: contact.phone.slice(1) } }));
  assert.equal(incognito.status, 200);
  assert.equal((await incognito.json()).resumedSession, id);
  const owner = await prisma.chatContact.findFirstOrThrow({ where: { externalId } });
  assert.equal(owner.location, "Lima");
  assert.equal(owner.name, contact.name + " · " + webIdentity(id, "").code);
  assert.equal(await prisma.conversation.count({ where: { webInboxPhone: contact.phone } }), 1);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId, id: { startsWith: "astra-web-welcome-" } } }), 1);
  const resumed = retry();
  resumed.headers.set("cookie", cookie.split(";")[0]);
  const response = await save(resumed);
  assert.equal(response.status, 200);
  const { resumedSession } = await response.json();
  assert.equal(resumedSession, id);
  const recent = await read(laptopSession);
  assert.ok(recent.older);
  const past = await (await history(new Request(origin, { headers: {
    "x-web-session": resumedSession, "x-history-before": recent.older,
  } }))).json();
  assert.equal(past.older, null);
  const all = [...past.messages, ...recent.messages];
  assert.equal(new Set(all.map(message => message.id)).size, 173);
  assert.equal(all.length, 173);
  assert.ok(past.messages.some((m: { photoId?: string }) => m.photoId === photo));
  assert.ok(past.messages.some((m: { erpDocument?: string }) => m.erpDocument === "COT-QA"));
  const reload = post({ action: "resume", sessionId: randomUUID() });
  reload.headers.set("cookie", laptop.headers.get("set-cookie")!.split(";")[0]);
  assert.equal((await (await save(reload)).json()).resumedSession, id);
  const message = "Consulta al retomar desde la laptop";
  assert.equal((await ask(post({ message, context: { sessionId: laptopSession } }))).status, 200);
  assert.equal(await prisma.chatMessage.count({ where: { conversationId, direction: "INBOUND", content: message } }), 1);
  assert.ok((await read(id)).messages.some((m: { text: string }) => m.text === message));
  const inbox = await getConversations({ channel: "WEB", phone: contact.phone, includeTotal: true, page: 1, limit: 10 });
  assert.equal(inbox.total, 1);
  assert.equal(inbox.items[0].id, conversationId);
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId: next } }), 0);
});

test("una sesión antigua recupera su propio celular local y conserva los mensajes al recargar", { skip: !local }, async t => {
  const id = randomUUID(), other = randomUUID(), contact = testWebContact(id);
  const ids = [id, other].map(session => webIdentity(session, ""));
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId: { in: ids.map(key => key.externalId) } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: [id, other] } } });
    await prisma.$disconnect();
  });
  for (const [index, sessionId] of [id, other].entries()) {
    await prisma.conversation.create({ data: { id: ids[index].conversationId, channel: "WEB", contact: { create: {
      externalId: ids[index].externalId, channel: "WEB", name: contact.name, phone: contact.phone.slice(3),
    } } } });
    await prisma.shopAssistantLog.create({ data: { sessionId, userMessage: "Historial antiguo " + index } });
  }
  const resume = async (sessionId: string) => (await (await save(post({ action: "resume", sessionId }))).json()).resumedSession;
  assert.equal((await read(id)).hasContact, false);
  assert.equal(await resume(id), id);
  assert.equal(await resume(id), id);
  assert.equal(await resume(other), null);
  const resumeRegistered = async (sessionId: string, phone?: string) => {
    const response = await save(post({ action: "resume", sessionId, useRegisteredContact: true, phone }));
    assert.equal(response.status, 200);
    return (await response.json()).resumedSession;
  };
  assert.equal(await resumeRegistered(other), id);
  const privateLink = await save(post({ action: "resume", sessionId: other, privateLink: true, useRegisteredContact: true }));
  assert.equal((await privateLink.json()).resumedSession, null);
  assert.equal(privateLink.headers.get("set-cookie"), null);
  assert.equal(await resumeRegistered(other, testWebContact(other).phone), null);
  assert.equal(await resumeRegistered(randomUUID(), contact.phone), null);
  await prisma.chatContact.update({ where: { channel_externalId: { channel: "WEB", externalId: ids[1].externalId } },
    data: { name: "Contacto diferente" } });
  assert.equal(await resumeRegistered(other), id);
  assert.equal((await read(id)).hasContact, true);
  assert.deepEqual((await read(id)).messages.map((m: {text: string}) => m.text), ["Historial antiguo 0"]);
  assert.equal((await read(other)).messages[0].text, "Historial antiguo 1");
  const recover = (sessionId: string, phone: string) => save(post({ sessionId, contact: { ...contact, phone }, remember: true, recoverOnly: true }));
  assert.equal((await recover(other, testWebContact(other).phone)).status, 409);
  assert.equal(await prisma.conversation.count({ where: { webInboxPhone: contact.phone } }), 1);
  assert.equal((await (await recover(randomUUID(), contact.phone)).json()).resumedSession, id);
  assert.equal((await (await recover(other, contact.phone)).json()).resumedSession, id);
  // Old chats have no dedicated registration row. Recovery still works when
  // the most recent inbox message points to a turn that no longer exists.
  await prisma.shopAssistantLog.deleteMany({ where: { sessionId: id, intent: "web-contact" } });
  const turn = await prisma.shopAssistantLog.findFirstOrThrow({ where: { sessionId: id } });
  await prisma.chatMessage.createMany({ data: [turn.id, randomUUID()].map((logId, i) => ({
    id: "shop:" + logId + ":0", conversationId: ids[0].conversationId, content: "Mensaje antiguo",
    senderType: "CUSTOMER", direction: "INBOUND", createdAt: new Date(Date.now() + i),
  })) });
  assert.equal((await (await recover(randomUUID(), contact.phone)).json()).resumedSession, id);
});

test("dos navegadores que registran a la vez conservan un solo chat por celular", { skip: !local }, async t => {
  const sessions = [randomUUID(), randomUUID(), randomUUID()];
  const contact = { ...testWebContact(sessions[0]), name: "José Peña" };
  const submit = (i: number, phone: string) => save(post({ sessionId: sessions[i], remember: true,
    contact: { name: i ? "Otro nombre" : contact.name, phone } }));
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId: { in: sessions.map(id => webIdentity(id, "").externalId) } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: sessions } } });
    await prisma.$disconnect();
  });
  const results = await Promise.all([submit(0, contact.phone), submit(1, contact.phone.slice(3))]);
  const ids = await Promise.all(results.map(async (response, i) => {
    assert.equal(response.status, 200);
    return (await response.json()).resumedSession ?? sessions[i];
  }));
  assert.equal(ids[0], ids[1]);
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId: { in: sessions } } }), 1);
  const other = await submit(2, testWebContact(sessions[2]).phone);
  assert.equal(other.status, 200);
  assert.equal((await other.json()).resumedSession, undefined);
  assert.equal((await submit(2, contact.phone)).status, 409);
});

test("20 pestañas reabren el mismo historial aunque conserven sesiones distintas", { skip: !local }, async t => {
  const id = randomUUID(), contact = testWebContact(id);
  const { externalId, conversationId } = webIdentity(id, "");
  const tabs = Array.from({ length: 20 }, () => randomUUID());
  t.after(async () => {
    await prisma.chatContact.deleteMany({ where: { externalId } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: { in: [id, ...tabs] } } });
    await prisma.$disconnect();
  });
  const first = await save(post({ sessionId: id, contact, remember: true }));
  assert.equal(first.status, 200);
  const cookie = first.headers.get("set-cookie")!.split(";")[0];
  await prisma.shopAssistantLog.create({ data: { sessionId: id, userMessage: "Pregunta anterior" } });
  const resume = (sessionId: string, phone?: string, remembered = true) => {
    const request = post({ action: "resume", sessionId, phone });
    if (remembered) request.headers.set("cookie", cookie);
    return save(request);
  };
  const results = await Promise.all(tabs.map((tab, i) => resume(tab, i % 2 ? contact.phone.slice(3) : undefined)));
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal((await result.json()).resumedSession, id);
  }
  assert.equal((await (await resume(id, contact.phone, false)).json()).resumedSession, id);
  assert.equal((await (await resume(tabs[0], contact.phone, false)).json()).resumedSession, null);
  assert.equal((await (await resume(tabs[0], testWebContact(tabs[0]).phone)).json()).resumedSession, null);
  const fresh = await Promise.all(tabs.map((sessionId, i) => save(post({
    sessionId, contact: { ...contact, name: "Visitante " + i }, remember: true,
  }))));
  for (const result of fresh) {
    assert.equal(result.status, 200);
    assert.equal((await result.json()).resumedSession, id);
  }
  assert.ok((await read(id)).messages.some((m: { text: string }) => m.text === "Pregunta anterior"));
  assert.equal(await prisma.chatMessage.count({ where: { conversationId } }), 1);
  assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId: { in: tabs } } }), 0);
});
