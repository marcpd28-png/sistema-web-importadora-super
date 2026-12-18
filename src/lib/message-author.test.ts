import assert from "node:assert/strict";
import test from "node:test";
import { chatAuthor } from "./message-author";
import { parseInboxInvalidation } from "./inbox-realtime-events";
import { dedupeSocialMessages, safeSocialMessage, type SocialMessage } from "./social-inbox";

test("la respuesta conserva el nombre del envío y los clientes no pueden asignarse autor", () => {
  assert.equal(chatAuthor("AGENT", { authorName: " Candy " }), "Candy");
  assert.equal(chatAuthor("AGENT", { provider: "ycloud", author: " Ana " }), "Ana");
  assert.equal(chatAuthor("CUSTOMER", { provider: "ycloud", author: " Ana " }), null);
  assert.equal(chatAuthor("BOT", { authorName: "Candy" }), "Super Bot");
  assert.equal(chatAuthor("CUSTOMER", { authorName: "Candy" }), null);
  assert.equal(chatAuthor("AGENT", { assignedUser: "Candy" }), "Equipo");
  assert.equal(chatAuthor("AGENT", { authorName: "nombre@example.test" }), "Equipo");
});

const token = "95041204" + "0".repeat(32);
const message: SocialMessage = {
  id: "22", contactInboxId: "11", messageType: "outgoing", senderType: "api",
  createdAt: "2026-12-16T11:00:00Z", text: null, attachments: [], deletedAt: null, sendError: null,
};

test("identifica al bot solo con un origen comprobado y no expone el token", () => {
  const bot = safeSocialMessage({ ...message, clientId: token });
  assert.equal(bot.authorName, "Super Bot");
  assert.equal(Object.hasOwn(bot, "clientId"), false);
  assert.equal(safeSocialMessage({ ...message, senderType: "bot" }).authorName, "Super Bot");
  assert.equal(safeSocialMessage({ ...message, authorName: "Candy" }).authorName, undefined);
  assert.equal(safeSocialMessage({ ...message, clientId: token.slice(1) }).authorName, undefined);
  assert.equal(safeSocialMessage({ ...message, messageType: "incoming", clientId: token }).authorName, undefined);
});

test("el acuse y la copia de Messenger conservan la firma, incluso si el identificador llega después", () => {
  const ack = { ...message, authorName: "Candy", sourceId: null };
  const confirmed = { ...message, sourceId: "m-1" };
  const echo = { ...confirmed, id: "23", senderType: "user" };
  for (const page of [[ack, confirmed, echo], [echo, confirmed, ack], [ack, echo], [echo, ack]]) {
    const result = dedupeSocialMessages(page);
    assert.equal(result.length, 1);
    assert.equal(result[0].id, "23");
    assert.equal(result[0].authorName, "Candy");
  }
  // Two independently attributed replies can have identical contents.
  assert.equal(dedupeSocialMessages([ack, { ...echo, authorName: "Geydy" }]).length, 2);
});

test("el evento del puente solo guarda los identificadores y el aviso al navegador no incluye el nombre ni el texto", () => {
  const registered: string[][] = [];
  const event = { eventType: "messageCreated", data: { ...message, clientId: token, conversationId: "123", text: "privado" } };
  const raw = JSON.stringify({ batch: [event, { ...event, data: { ...event.data, senderType: "user" } },
    { ...event, data: { ...event.data, clientId: undefined } }, { ...event, eventType: "messageUpdated" }] });
  const notice = parseInboxInvalidation(raw, (chat, id) => registered.push([chat, id]));
  assert.deepEqual(registered, [["123", "22"]]);
  assert.deepEqual(notice, { ids: ["123"], all: false });
});
