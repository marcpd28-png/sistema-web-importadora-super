import test from "node:test";
import assert from "node:assert/strict";
import { parseInboxInvalidation, filterInboxInvalidation, mergeInboxInvalidations } from "./inbox-realtime-events";
import { createInboxEventPump } from "./inbox-realtime-client";
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test("notificaciones eliminan contenido privado y descartan escritura/formatos desconocidos", () => {
  const frame = JSON.stringify({ batch: [{ eventType: "messageCreated", data: { conversationId: "123", text: "private", attachments: ["secret"] } }, { eventType: "typing", data: { conversationId: "456" } }] });
  assert.deepEqual(parseInboxInvalidation(frame), { ids: ["123"], all: false });
  assert.equal(parseInboxInvalidation('{"eventType":"typing","data":{}}'), null);
  assert.equal(parseInboxInvalidation("invalid"), null);
});
test("la respuesta de una asesora actualiza el chat sin exponer el texto en el aviso", () => {
  const frame = JSON.stringify({
    eventType: "messageCreated",
    data: { conversationId: "123", messageType: "outgoing", senderType: "user", text: "Solo en el historial" },
  });
  const notice = parseInboxInvalidation(frame);
  assert.ok(notice);
  assert.deepEqual(notice, { ids: ["123"], all: false });
  assert.deepEqual(filterInboxInvalidation(notice, ["123"]), notice);
  assert.equal(filterInboxInvalidation(notice, ["456"]), null);
});
test("cada asesora solo recibe identificadores permitidos y no se cachea la asignación", () => {
  const event = { ids: ["1", "2"], all: false };
  assert.deepEqual(filterInboxInvalidation(event, ["1"]), { ids: ["1"], all: false });
  assert.equal(filterInboxInvalidation(event, ["3"]), null);
  assert.deepEqual(filterInboxInvalidation(event, ["2"]), { ids: ["2"], all: false });
  assert.deepEqual(filterInboxInvalidation({ ids: ["2"], all: true }, ["1"]), { ids: [], all: true });
});
test("las ráfagas se limitan sin perder la señal de recuperar datos", () => {
  const merged = mergeInboxInvalidations({ ids: Array.from({ length: 200 }, (_, i) => String(i)), all: false }, { ids: ["201"], all: false });
  assert.equal(merged.ids.length, 200); assert.equal(merged.all, true);
});
test("un evento durante una actualización lenta genera una segunda lectura, sin solapamiento", async () => {
  let release!: () => void, active = 0, maximum = 0; const calls: string[][] = [];
  const pump = createInboxEventPump(async value => {
    active++; maximum = Math.max(maximum, active); calls.push(value.ids);
    if (calls.length === 1) await new Promise<void>(resolve => { release = resolve; });
    active--;
  }, 1);
  pump.push({ ids: ["1"], all: false }); await sleep(20);
  pump.push({ ids: ["2"], all: false }); pump.push({ ids: ["2", "3"], all: false });
  release(); await sleep(20); pump.stop();
  assert.equal(maximum, 1); assert.deepEqual(calls, [["1"], ["2", "3"]]);
});
test("al desmontar la bandeja se cancelan eventos pendientes", async () => {
  let count = 0; const pump = createInboxEventPump(async () => { count++; }, 10);
  pump.push({ ids: [], all: true }); pump.stop(); await sleep(25); assert.equal(count, 0);
});
