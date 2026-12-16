import assert from "node:assert/strict";
import test from "node:test";
import { createSuperBotReplyHandler } from "../super-bot-internal-reply";
import { createSuperBotEventStore } from "../super-bot-security";
import { createSuperBotService } from "../super-bot";
import { ICE_KEY, extendHistory, iceDecision, iceProposal, iceSelection } from "./messenger-order";
import { MESSENGER_LIKE, type MessengerTurn } from "./messenger-pet";

let seq = 0;
function turn(text: string, role: "user" | "assistant" = "user", image = false) {
  return { id: String(++seq), text, role, image, at: new Date(seq * 1000).toISOString() };
}
const bot = (text: string) => turn(text, "assistant");
const row = { id: "ice", name: "MAQUINA PARA HACER HIELO (TX-H334)", code: "N1434",
  stockUnits: 1, isVisible: true, unitPrice: 359, wholesalePrice: 299, wholesaleMinQty: 3 };
const load = async () => ({ productId: row.id, row });
const selected = [turn("La máquina para hacer hielos N1434"), bot("N1434 mayorista desde 3"), turn("1 unidad")];
const history = [
  ...selected, bot("S/ 359"), turn("Ok"), bot("Cotización"), turn("Puede ser con delivery?"),
  bot("El tablero de colores se agotó"), turn("No quiero tablero"), bot("Sin resultados"),
  turn("Es una máquina para hacer hielos"), bot("¿Cuál?"), turn("N1434"), bot("S/ 359"), turn("Sí"), bot("N1434"),
];
const photo = turn("", "user", true);
const all = [...history, photo, turn("2 unidades"), turn("N2452")];
const window = history.slice(-12);
const sticker: MessengerTurn = { message: "", hasAttachments: true, attachmentCount: 1, recentMessages: window };
const input = (message: string, recentMessages = selected) => ({ message, hasAttachments: false, recentMessages });
const extend = async () => extendHistory(window, all, photo.id);
const decide = (value: MessengerTurn) => iceDecision(value, null, load, extend);

test("recupera la cantidad elegida fuera de la ventana sin incorporar compras posteriores", async () => {
  assert.equal(iceSelection(window)?.quantity, null);
  assert.deepEqual(iceSelection(history), { quantity: 1, delivery: true });
  const proposal = iceProposal(photo.id, all, row)!;
  assert.equal(proposal.key, ICE_KEY);
  assert.equal(proposal.count, all.length);
  const actual = await iceDecision(sticker, MESSENGER_LIKE, load, extend);
  assert.equal(actual?.text, proposal.preview);
  assert.match(actual!.text, /TX-H334 \(N1434\)[^]*1 unidad[^]*S\/ 359.00, sin incluir envío[^]*distrito y ciudad/);
  assert.doesNotMatch(actual!.text, /confirmad|reservad|tablero|N2452|299|otra foto/i);
  assert.equal(iceProposal(photo.id, all, { ...row, stockUnits: 0 }), null);
  assert.notEqual(iceProposal(photo.id, all, { ...row, unitPrice: 399 })?.revision, proposal.revision);
  assert.equal(extendHistory(window, [...history, ...all], photo.id), window);
  assert.equal(extendHistory(window, all, "missing"), window);
  assert.equal(extendHistory(window, all.slice(5), photo.id), window);
  assert.deepEqual(extendHistory(window.slice(1), all), window.slice(1));
});

test("el puente compacta espacios y saltos de línea sin borrar la elección del comprador", async () => {
  const previous = iceProposal(photo.id, all, row)!.preview;
  const older = [...selected, bot(previous), ...Array.from({ length: 11 }, (_, i) =>
    i % 2 ? turn("Ok") : bot("Seguimiento " + i))];
  const recent = older.slice(-12).map(m => ({ ...m, text: m.text.replace(/\s+/g, " ") }));
  const delivery = input("¿Puede ser con delivery?", recent);
  assert.equal(await iceDecision(delivery, null, load, async () => recent), null);
  const reply = await iceDecision(delivery, null, load, async h => extendHistory(h, older));
  assert.match(reply!.text, /N1434[^]*Cantidad 1 unidad[^]*359.00/);
  const cancelled = [...older, turn("Ya no quiero la máquina")];
  assert.equal(await iceDecision(input("Ok", cancelled.slice(-12)), null, load, async h => extendHistory(h, cancelled)), null);
});

test("una reacción, delivery o cantidad explícita retoma la selección sin confirmar pedidos", async () => {
  for (const message of ["👍", "👍🏾", "Ok", "Sí", "¿Puede ser con delivery?", "Hacen envíos?", "Quisiera 1", "1 unidad"]) {
    const reply = await decide(input(message));
    assert.match(reply!.text, /N1434[^]*S\/ 359.00[^]*distrito/);
  }
  const batch = await iceDecision({ ...sticker, message: "1 unidad" }, MESSENGER_LIKE, load, extend);
  assert.match(batch!.text, /N1434[^]*S\/ 359.00/);
  const unknown = await decide(input("ok", selected.slice(0, 2)));
  assert.match(unknown!.text, /Cuántas unidades/);
  assert.doesNotMatch(unknown!.text, /S\//);
  assert.equal(await decide(input("Ok", [bot("N1434 1 unidad")])), null);
});

test("recalcula precio, cantidad, mínimo y disponibilidad sin combinar otros códigos", async () => {
  const updated = { ...row, unitPrice: 360, wholesalePrice: 280, stockUnits: 4 };
  for (const [qty, total] of [[1, 360], [2, 720], [3, 840]]) {
    const reply = await iceDecision(input("Quisiera " + qty), null, async () => ({ productId: row.id, row: updated }), extend);
    assert.ok(reply?.text.includes("S/ " + total + ".00"));
  }
  for (const change of [{ stockUnits: 0 }, { isVisible: false }, { unitPrice: 0 }, { name: "Otra máquina" }, { id: "otro" }]) {
    const reply = await iceDecision(input("Ok"), null, async () => ({ productId: row.id, row: { ...row, ...change } }), extend);
    assert.doesNotMatch(reply!.text, /S\/|confirmado|reservado/);
  }
  assert.doesNotMatch((await decide(input("2 unidades")))!.text, /S\//);
  assert.equal(await decide(input("N1434 y N2452, 3 unidades")), null);
});

test("otra solicitud, negación, foto real, pausa o regla revocada no genera la oferta", async () => {
  for (const text of ["No quiero la máquina", "No", "Quiero un asesor", "Otro producto", "N2452", "Quiero un ventilador", "Ya pagué", "Mi distrito es Surco"]) {
    assert.equal(await decide(input(text)), null);
    assert.equal(await decide(input("ok", [...selected, turn(text)])), null);
  }
  assert.equal(await iceDecision(sticker, "another", load, extend), null);
  assert.equal(await iceDecision({ ...sticker, attachmentCount: 2 }, MESSENGER_LIKE, load, extend), null);
  assert.equal(await iceDecision(sticker, MESSENGER_LIKE, async () => null, extend), null);
  assert.equal(await decide({ ...input("Ok"), productContextCode: "N2452" }), null);
});

test("la respuesta de Messenger no usa visión, no cambia de producto y respeta pausa y derivación", async () => {
  const secret = "isolated".repeat(6);
  let paused = false, calls = 0;
  const post = createSuperBotReplyHandler({
    eventStore: createSuperBotEventStore(), getConfiguredKey: () => secret, log: () => undefined,
    getAutomationState: async () => paused ? "paused" : "enabled",
    telemetry: { reserve: async () => ({ kind: "untracked", id: null }), responded: async () => true,
      paused: async () => undefined, failed: async () => undefined },
    messengerDecision: value => { calls++; return iceDecision(value, MESSENGER_LIKE, load, extend); },
    answer: createSuperBotService({
      answerShopAssistant: async () => assert.fail("no buscar alternativas"),
      matchProductImage: async () => assert.fail("no analizar el pulgar como foto"),
      composeLiveReply: async () => assert.fail("no reescribir la cotización"),
    }),
  });
  const send = (eventId: string, message = "") => post(new Request("https://test.invalid", { method: "POST",
    headers: { "x-super-bot-key": secret }, body: JSON.stringify({ ...sticker, channel: "messenger", conversationId: "55", eventId, message }),
  }));
  for (const result of await Promise.all([send("e1"), send("e1")])) {
    const { reply } = await result.json();
    assert.match(reply.text, /N1434[^]*359.00/);
    assert.equal(reply.products, undefined);
  }
  assert.equal(calls, 1);
  assert.equal((await (await send("e2", "Quiero un asesor")).json()).reply.meta.intent, "human-assistance");
  paused = true;
  assert.equal((await send("e3")).status, 409);
});
