import { testWebContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { POST as continueMessenger } from "../app/api/shop-assistant/messenger/route";
import { GET as readHistory } from "../app/api/shop-assistant/history/route";
import { POST as saveContact } from "../app/api/shop-assistant/contact/route";
import { greetingInquiry } from "./messenger-inquiry";
import { prisma } from "./prisma";
import { createShopAssistantLog } from "./shop-assistant-log";
import { catalogPhotoUrls } from "./telegram-product-image";
import { readWebAgents } from "./web-chat";
import { webChatSale } from "./web-chat-sales";
import { webIdentity } from "./web-inbox";
import { messengerVisitIntent, sendMessengerWelcome } from "./web-messenger-entry";

const url = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "messenger_test";

test("Messenger continúa la consulta una sola vez y el chat muestra la foto del producto", { skip: !isolated }, async t => {
  const previous = process.env.SUPER_BOT_LIVE_AI_ENABLED;
  process.env.SUPER_BOT_LIVE_AI_ENABLED = "false";
  t.after(async () => {
    if (previous === undefined) delete process.env.SUPER_BOT_LIVE_AI_ENABLED;
    else process.env.SUPER_BOT_LIVE_AI_ENABLED = previous;
    await prisma.$disconnect();
  });
  t.mock.method(globalThis, "fetch", async () => { throw Error("Sin red en las pruebas"); });
  const since = new Date(Date.now() - 60000);
  await prisma.astraDeliveryChannel.upsert({
    where: { channel: "WEB" }, create: { channel: "WEB", enabledFrom: since }, update: { enabledFrom: since },
  });
  await prisma.storeSettings.upsert({ where: { id: 1 }, create: { id: 1, botMasterSwitch: true }, update: { botMasterSwitch: true } });
  const code = "QA51370";
  const imageUrl = "/uploads/products/parlante-messenger-prueba.webp";
  const product = await prisma.product.upsert({
    where: { code }, update: {}, create: {
      code, slug: code.toLowerCase(), name: "Parlante portátil de prueba", category: "Parlantes",
      isVisible: true, stockUnits: 3, unitPrice: 99, imageUrl, localImageUrl: imageUrl,
    },
  });
  const question = "Precio de " + code;

  for (const scenario of ["con nombre de Messenger", "sin nombre", "sin contexto", "pregunta escrita", "Astra en pausa"]) await t.test(scenario, async () => {
    const sessionId = randomUUID(), token = randomUUID();
    const { conversationId } = webIdentity(sessionId, "");
    const paused = scenario === "Astra en pausa";
    const hasContext = scenario !== "sin contexto" && scenario !== "pregunta escrita";
    const firstName = paused ? "Ana" : scenario === "sin nombre" ? undefined : "Lucía";
    await prisma.astraCheckout.create({ data: {
      id: token, channel: "MESSENGER", conversationId: "qa-messenger", messageId: token, kind: "messenger-link",
      payload: { question: hasContext ? question : greetingInquiry, ...(firstName ? {firstName} : {}) }, status: "accepted",
    } });
    const save = () => saveContact(new Request("http://localhost/api/shop-assistant/contact", {
      method: "POST", headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
      body: JSON.stringify({ sessionId, messengerToken: token, contact: { ...testWebContact(sessionId), name: "Lucía" } }),
    }));
    if (paused) {
      const contactResponse = await save();
      assert.equal(contactResponse.status, 200);
      assert.equal((await contactResponse.json()).userMessage, "");
      await prisma.conversation.update({ where: { id: conversationId }, data: { botEnabled: false } });
    }
    const open = () => continueMessenger(new Request("http://localhost/api/shop-assistant/messenger", {
      method: "POST", body: JSON.stringify({ token, sessionId }),
    }));
    if (!paused) {
      assert.equal((await open()).status,409);
      assert.equal(await prisma.conversation.count({ where: { id: conversationId } }), 0);
      assert.equal(await prisma.shopAssistantLog.count({ where: { sessionId } }), 0);
      const contactResponse = await save();
      assert.equal(contactResponse.status, 200);
      assert.equal((await contactResponse.json()).userMessage, "");
    }
    assert.deepEqual((await Promise.all([open(), open()])).map(response => response.status), [204, 204]);
    assert.equal(await prisma.shopAssistantLog.count({where:{sessionId,intent:"web-contact"}}),1);
    const history = await readHistory(new Request("http://localhost/api/shop-assistant/history?sessionId="+sessionId));
    const historyData = await history.json();
    assert.equal(historyData.firstName, "Lucía");
    assert.equal(historyData.messengerOrigin, true);
    const greeting = "¡Hola, Lucía! ¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?";
    assert.deepEqual(historyData.messages.map((m: { text: string }) => m.text), hasContext ? [greeting, question] : [greeting]);
    const imported = await prisma.shopAssistantLog.findMany({ where: { sessionId, id: { startsWith: "messenger-" } } });
    assert.deepEqual(imported.map(row => [row.userMessage, row.intent, row.finalReply]),
      hasContext ? [[question, paused ? "web-human" : "web-astra", null]] : [["", messengerVisitIntent, null]]);
    if (scenario === "pregunta escrita") await createShopAssistantLog({ sessionId, userMessage: question });

    process.env.SUPER_BOT_LIVE_AI_ENABLED = "true";
    try {
      const welcomed = await Promise.all([sendMessengerWelcome(sessionId), sendMessengerWelcome(sessionId)]);
      assert.equal(welcomed.filter(Boolean).length, 0);
      assert.deepEqual((await readWebAgents(sessionId)).map(m => m.text), [greeting]);
    } finally {
      process.env.SUPER_BOT_LIVE_AI_ENABLED = "false";
    }
    if (scenario === "sin contexto") await createShopAssistantLog({ sessionId, userMessage: question });

    const message = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId, content: question } });
    assert.equal(await webChatSale(conversationId, message.id, message.createdAt), !paused);
    const replies = await readWebAgents(sessionId);
    if (paused) assert.deepEqual(replies.map(m => m.text), [greeting]);
    else assert.ok(replies.some(reply => reply.catalogPhoto === catalogPhotoUrls(code, product)[0]));
    assert.equal(await prisma.astraSale.count({ where: { conversationId } }), 0);
  });
});
