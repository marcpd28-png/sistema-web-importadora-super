import assert from "node:assert/strict";
import test from "node:test";
import { candidates, matches, renderText, type Input } from "../bot-studio/logic";
import { createSuperBotReplyHandler } from "../super-bot-internal-reply";
import { createSuperBotEventStore } from "../super-bot-security";
import { MESSENGER_LIKE, normalizeSticker } from "./messenger-pet";
import { proposeCorrection } from "./proposal";

const input: Input = { channel: "messenger", conversationId: "23", message: "¿Precio por MAYOR?" };
const basic = {
  channel: "all",
  mode: "contains",
  keywords: ["mayor"],
  segmentId: null,
  priority: 40,
  allowImage: false,
};
const group = { ...basic, segmentId: "demo", channel: "messenger" };
test("frases completas, sin distinguir tildes ni coincidencias dentro de palabras", () => {
  assert.ok(matches("¡Envíos a Perú!", ["envios a peru"], "exact"));
  assert.ok(matches("Quiero mi catálogo", ["catalogo", "precios"], "contains"));
  assert.ok(matches("Envíos a Lima", ["envios"], "prefix"));
  assert.ok(!matches("comprar solo", ["sol"], "contains"));
  assert.ok(!matches("quiero un envío", ["envio"], "prefix"));
  assert.ok(!matches("quiero un envío", ["envio"], "exact"));
});
test("prioriza segmentos y canal, protege adjuntos y separa primera visita", () => {
  assert.equal(candidates([basic, group], input, new Set())[0], basic);
  assert.equal(candidates([basic, group], input, new Set(["demo"]))[0], group);
  assert.equal(candidates([group], { ...input, channel: "telegram" }, new Set(["demo"])).length, 0);
  assert.equal(candidates([basic], { ...input, hasAttachments: true }, new Set()).length, 0);
  const all = { ...basic, priority: 90, allowImage: true };
  assert.equal(candidates([group, all], input, new Set(["demo"]))[0], all);
  const welcome = { ...basic, mode: "welcome", keywords: [] };
  assert.equal(candidates([welcome], input, new Set()).length, 0);
  assert.equal(candidates([welcome], { ...input, isFirstContact: true }, new Set()).length, 1);
});
test("el catálogo se valida antes de sustituir datos", () => {
  const product = {
    code: "N2100",
    name: "Prueba",
    stockUnits: 4,
    isVisible: true,
    unitPrice: 25,
    wholesaleMinQty: 3,
    wholesalePrice: 20,
  };
  assert.equal(
    renderText("{{codigo}} {{precio}} / {{mayorista}} desde {{minimo}}", product),
    "N2100 S/ 25.00 / S/ 20.00 desde 3",
  );
  assert.equal(renderText("{{mayorista}}", { ...product, stockUnits: 2 }), null);
  assert.equal(renderText("{{precio}}", { ...product, isVisible: false }), null);
  assert.equal(renderText("{{precio}}"), null);
});
test("un Me gusta verificable nunca produce una propuesta de imagen desaparecida", () => {
  const key = normalizeSticker("1be3618a7de6021b18265e96496c92cd5fb2b635abe39588a070c2f153031857");
  assert.equal(key, MESSENGER_LIKE);
  const p = proposeCorrection(
    { id: "abc", imageHash: key, channel: "messenger" },
    [{ id: "abc", text: "", role: "user", image: true, at: "now" }],
    [],
  );
  assert.equal(p?.productCode, null);
  assert.match(p!.reason, /👍/);
});
test("reglas personalizadas respetan las pausas, al asesor y los reintentos", async () => {
  const secret = "isolated".repeat(5);
  let calls = 0,
    paused = false;
  const post = createSuperBotReplyHandler({
    getConfiguredKey: () => secret,
    eventStore: createSuperBotEventStore(),
    getAutomationState: async () => (paused ? "paused" : "enabled"),
    log: () => undefined,
    telemetry: {
      reserve: async () => ({ kind: "untracked", id: null }),
      responded: async () => true,
      paused: async () => {},
      failed: async () => {},
    },
    automaticReply: async () => {
      calls++;
      return { text: "Respuesta personalizada" };
    },
    messengerDecision: async () => null,
    answer: async () => ({ text: "Asesor" }),
  });
  const send = (eventId: string, message: string) =>
    post(
      new Request("https://test.invalid", {
        method: "POST",
        headers: { "x-super-bot-key": secret },
        body: JSON.stringify({ ...input, eventId, message }),
      }),
    );
  for (const response of await Promise.all([send("abc", "hola"), send("abc", "hola")]))
    assert.equal((await response.json()).reply.text, "Respuesta personalizada");
  assert.equal((await (await send("def", "quiero hablar con un asesor")).json()).reply.text, "Asesor");
  paused = true;
  assert.equal((await send("ghi", "hola")).status, 409);
  assert.equal(calls, 1);
});
