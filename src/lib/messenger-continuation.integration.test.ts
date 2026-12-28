import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { POST as continueMessenger } from "../app/api/shop-assistant/messenger/route";
import { greetingInquiry } from "./messenger-inquiry";
import { prisma } from "./prisma";
import { createShopAssistantLog } from "./shop-assistant-log";
import { catalogPhotoUrls } from "./telegram-product-image";
import { readWebAgents } from "./web-chat";
import { webChatSale } from "./web-chat-sales";
import { webIdentity } from "./web-inbox";

const url = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "messenger_test";

test("Messenger continúa la consulta una sola vez y el chat muestra la foto del producto", { skip: !isolated }, async t => {
  t.after(async () => { await prisma.$disconnect(); });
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

  for (const scenario of ["con contexto", "sin contexto", "Astra en pausa"]) await t.test(scenario, async () => {
    const sessionId = randomUUID(), token = randomUUID();
    const { conversationId } = webIdentity(sessionId, "");
    await createShopAssistantLog({ sessionId, userMessage: "Compartí mis datos de contacto." }, { name: "Lucía", phone: null });
    const paused = scenario === "Astra en pausa";
    if (paused) await prisma.conversation.update({ where: { id: conversationId }, data: { botEnabled: false } });
    const hasContext = scenario !== "sin contexto";
    await prisma.astraCheckout.create({ data: {
      id: token, channel: "MESSENGER", conversationId: "qa-messenger", messageId: token, kind: "messenger-link",
      payload: { question: hasContext ? question : greetingInquiry }, status: "accepted",
    } });
    const open = () => continueMessenger(new Request("http://localhost/api/shop-assistant/messenger", {
      method: "POST", body: JSON.stringify({ token, sessionId }),
    }));
    assert.deepEqual((await Promise.all([open(), open()])).map(response => response.status), [204, 204]);
    const imported = await prisma.shopAssistantLog.findMany({ where: { sessionId, id: { startsWith: "messenger-" } } });
    assert.deepEqual(imported.map(row => [row.userMessage, row.intent, row.finalReply]),
      hasContext ? [[question, paused ? "web-human" : "web-astra", null]] : []);
    if (!hasContext) await createShopAssistantLog({ sessionId, userMessage: question });

    const message = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId, content: question } });
    assert.equal(await webChatSale(conversationId, message.id, message.createdAt), !paused);
    const replies = await readWebAgents(sessionId);
    if (paused) assert.deepEqual(replies, []);
    else assert.ok(replies.some(reply => reply.catalogPhoto === catalogPhotoUrls(code, product)[0]));
    assert.equal(await prisma.astraSale.count({ where: { conversationId } }), 0);
  });
});
