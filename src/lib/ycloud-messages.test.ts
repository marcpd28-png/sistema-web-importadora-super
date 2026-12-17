import assert from "node:assert/strict";
import test from "node:test";
import { decodeYCloudEvent, nextStatus } from "./ycloud-events";
import { whatsAppPayload } from "./ycloud-send";

const from = "+15550001111";
const to = "+15550002222";
const inbound = (message: object) => decodeYCloudEvent({
  type: "whatsapp.inbound_message.received",
  whatsappInboundMessage: { id: "test", from: to, to: from, ...message },
}, from)!;

test("WhatsApp registra contenido enriquecido y evita enlaces ajenos", () => {
  assert.equal(inbound({ type: "interactive", interactive: { list_reply: { title: "Precio" } } }).content, "Precio");
  assert.match(inbound({ type: "location", location: { latitude: 0, longitude: -77 } }).content, /0, -77/);
  assert.equal(inbound({ type: "image", image: { link: "https://other.invalid/file" } }).mediaUrl, null);
  assert.equal(inbound({ type: "sticker", sticker: { link: "https://api.ycloud.com/v2/whatsapp/media/download/z" } }).messageType, "IMAGE");
  assert.equal(inbound({ type: "text", from: null, fromUserId: "PE.1234" }).address, "PE.1234");
  assert.match(inbound({ type: "contacts", contacts: [{ name: { formatted_name: "Ada" } }] }).content, /Ada/);
});

test("el orden de llegada de los recibos no revierte la entrega", () => {
  assert.equal(nextStatus("sent", "delivered"), "delivered");
  assert.equal(nextStatus("read", "sent"), "read");
  assert.equal(nextStatus("delivered", "failed"), "delivered");
  assert.equal(nextStatus("pending", "uncertain"), "uncertain");
  assert.equal(nextStatus("uncertain", "sent"), "sent");
});

test("respuestas con referencia, destinatario y adjuntos restringidos a la tienda", () => {
  const base = { requestId: "123", content: "Hola" };
  assert.deepEqual(whatsAppPayload({ ...base, type: "TEXT" }, from, to, "wamid.1"), {
    from, to, externalId: "waout:123", type: "text", text: { body: "Hola" }, context: { message_id: "wamid.1" },
  });
  const pdf = whatsAppPayload({ ...base, type: "DOCUMENT", mediaUrl: "/uploads/documents/oferta.pdf" }, from, to);
  assert.match(JSON.stringify(pdf), /oferta.pdf/);
  for (const mediaUrl of ["//otro.test/a.jpg", "/uploads/documents/../a.jpg", "/uploads/documents/a.pdf"]) {
    assert.throws(() => whatsAppPayload({ ...base, type: "IMAGE", mediaUrl }, from, to));
  }
});
