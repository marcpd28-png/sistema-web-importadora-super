import assert from "node:assert/strict";
import test from "node:test";
import { chatAuthor } from "./message-author";
import { safeSocialMessage, type SocialMessage } from "./social-inbox";

test("la respuesta conserva el nombre del envío y los clientes no pueden asignarse autor", () => {
  assert.equal(chatAuthor("AGENT", { authorName: " Candy " }), "Candy");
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
