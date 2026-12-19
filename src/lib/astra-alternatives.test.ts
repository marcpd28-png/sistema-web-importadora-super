import assert from "node:assert/strict";
import test from "node:test";
import { defaults, type Evidence } from "./astra-policy";
import { resolveSales, refreshResolution } from "./astra-sales-resolution";
import { inquiryDigest } from "./astra-sales-context";
import { recentTurns } from "./astra-conversation";
import { clarification } from "./astra-inquiry-routing";
import { currentBatch } from "./astra-dispatch";
import { catalogPhotoUrls } from "./telegram-product-image";
import { deliveryPhotos } from "./astra-product-delivery";
import type { Turn } from "./whatsapp-draft";

const product = (
  code: string,
  name: string,
  unitPrice: number,
  category = "Ventiladores y climatización",
) => ({
  id: "sku-" + code,
  code,
  name,
  category,
  unitPrice,
  stockUnits: 4,
  isVisible: true,
  brand: null,
  externalCode: null,
});
const rows = [
  product("N122", "Foco ventilador LED de techo", 49),
  product("N2020", "Foco ventilador 6 aspas E27", 79),
  product("N2545", "Foco ventilador con control 48W", 120),
  product("N1000", "Ventilador para laptop", 29, "Computación"),
  { ...product("N199", "Ventilador de techo", 30), stockUnits: 0 },
  product("AA55-NEGRO", "Parlante Boom negro", 110, "Parlantes"),
  product("AA55-AZUL", "Parlante Boom azul", 110, "Parlantes"),
  product("AA56", "Parlante Chime rojo", 80, "Parlantes"),
  product("AA57", "Parlante Pop", 90, "Parlantes"),
  product("AA58", "Parlante Premium", 160, "Parlantes"),
  product("TV88", "LED TV 43INCH", 930, "Televisores"),
  product("TV32", "LED TV 32INCH", 350, "Televisores"),
  product("NX21", "Consola retro", 60, "Consolas"),
  product("NX22", "Consola de videojuegos", 80, "Consolas"),
  product("NX23", "Mini consola", 110, "Consolas"),
];
const cards = rows.map((r) => ({
  ...r,
  unitPrice: "S/ " + r.unitPrice + ".00",
  unitPriceValue: r.unitPrice,
  unitsPerBox: 4,
  boxPriceValue: r.code === "NX23" ? 0 : 160,
  catalogPhotos: catalogPhotoUrls(r.code, { localImageUrl: "/uploads/products/" + r.code + ".png" }),
}));
const io = {
  identities: async () => rows,
  currentOptions: async (rs: typeof rows) =>
    rs.flatMap((r) => cards.filter((c) => c.id === r.id && c.stockUnits)),
  observePhoto: async () => null,
} as unknown as NonNullable<Parameters<typeof resolveSales>[4]>;
const now = new Date();
let id = 0;
const ask = (content: string): Turn => ({
  id: "shop:" + ++id,
  createdAt: now,
  senderType: "CUSTOMER",
  direction: "INBOUND",
  messageType: "TEXT",
  content,
  status: "sent",
});
const bot = (content: string, outgoingPhoto = false): Turn => ({
  ...ask(content),
  senderType: "BOT",
  direction: "OUTBOUND",
  astraReply: true,
  outgoingPhoto,
});
const fan = [
  bot("Foco ventilador LED de techo (N122) a S/ 49.00 por unidad.", true),
  ask("Ventilador de techo"),
];
const speaker = [bot("Parlante Boom (AA55-NEGRO) a S/ 110.00 por unidad.", true), ask("Parlantes")];
const run = (turns: Turn[], channel: "WEB" | "MESSENGER" | "WHATSAPP" = "MESSENGER") =>
  resolveSales(channel, "test", turns, defaults, io);

test("Los tres modelos conserva la lista, el orden y la solicitud por cajón, incluso tras una aclaración", async () => {
  const base = [
    bot("¿Qué modelo deseas consultar entre NX22, NX21, NX23?"),
    ask("x cajon"),
    ask("consola precio casero"),
  ];
  const asked = [ask("Los 2 modelos porfavor"), ...base];
  const first = await run(asked);
  assert.match(first?.text ?? "", /tres|3 opciones/i);
  const follow = await run([ask("Los 3 modelos"), bot("NX21", true), bot(first!.text, true), ...asked]);
  assert.deepEqual(
    follow?.evidence.products.map((r) => r.code),
    ["NX22", "NX21", "NX23"],
  );
  const result = await run([
    ask("Los 3 modelos"),
    bot("Encontré varias opciones. ¿Qué modelo o código te interesa?"),
    ...asked,
  ]);
  assert.deepEqual(
    result?.evidence.products.map((r) => r.code),
    ["NX22", "NX21", "NX23"],
  );
  assert.match(result?.text ?? "", /caja completa de 4 unidades, S\/ 160/);
  assert.match(result?.text ?? "", /sin precio por caja confirmado/i);
  assert.equal(
    await run([
      ask("Los 3 modelos"),
      { ...base[0], astraReply: false, senderType: "AGENT" },
      ...base.slice(1),
    ]),
    undefined,
  );
  assert.equal(await run([ask("Los 3 modelos"), base[0], ask("precio de parlantes")]), undefined);
});

test("Messenger conserva la oferta con foto y distingue productos relacionados de montaje confirmado", async () => {
  const result = await run([
    ask("Tiene más modelos"),
    ...fan,
    bot("Cooler (N1000)", true),
    ask("Cooler para laptop"),
  ]);
  assert.ok(result);
  assert.match(result.text, /techo/);
  assert.match(result.text, /no (?:puedo|tengo|está)/i);
  assert.match(result.text, /category=ventiladores/);
  assert.doesNotMatch(result.text, /N122|N1000|N199|código/);
  const e = result.evidence as Evidence;
  const selected = await run([
    ask("El segundo"),
    bot(result.text, true),
    { ...ask("Tiene más modelos"), shopping: e.shopping },
    ...fan,
  ]);
  assert.deepEqual(
    selected?.evidence.products.map((r) => r.code),
    ["N2545"],
  );
  assert.match(selected?.text ?? "", /no confirma el montaje/);
  assert.deepEqual(
    e.products.map((p) => p.code),
    ["N2020", "N2545"],
  );
  assert.deepEqual(
    (await deliveryPhotos(e, defaults, "Tiene más modelos", result.text, io.currentOptions)).map(
      (p) => p.code,
    ),
    ["N2020", "N2545"],
  );
  const again = await run([
    ask("No tengo los códigos"),
    bot("Dime el código"),
    ask("Tiene más modelos"),
    ...fan,
  ]);
  assert.match(again?.text ?? "", /N2020/);
  assert.doesNotMatch(again!.text, /envía.*código|qué modelo o código/i);
});
test("Web excluye la galería anterior y respeta el precio y la variante", async () => {
  const web = [bot("AA55-NEGRO", true), ...speaker];
  const cheap = await run([ask("Muéstrame algo más barato"), ...web], "WEB");
  assert.deepEqual(
    cheap?.evidence.products.map((p) => p.code),
    ["AA56", "AA57"],
  );
  const color = await run([ask("¿En otros colores?"), ...web], "WEB");
  assert.deepEqual(
    color?.evidence.products.map((p) => p.code),
    ["AA55-AZUL"],
  );
  const more = await run([ask("¿Otros modelos?"), bot(cheap!.text), ask("¿Más económicos?"), ...web], "WEB");
  assert.deepEqual(
    more?.evidence.products.map((p) => p.code),
    ["AA58"],
  );
});
test("No salta de tema, no atraviesa atención humana ni activa WhatsApp", async () => {
  for (const previous of [
    [],
    [{ ...fan[0], astraReply: false, senderType: "AGENT" as const }, fan[1]],
    [{ ...fan[0], status: "failed" }, fan[1]],
    [bot("Ok"), ask("Otra cosa"), ...fan],
    fan.map((t) => ({ ...t, createdAt: new Date(+now - 3_600_000) })),
  ])
    assert.equal(await run([ask("Tiene más modelos"), ...previous]), undefined);
  assert.equal(await run([ask("Tiene más modelos"), ...fan], "WHATSAPP"), undefined);
  assert.equal(await run([ask("Tiene más modelos y quiero hablar con una asesora"), ...fan]), undefined);
});
test("Revalida las opciones, los precios y el contexto de la conversación al despachar", async () => {
  const turns = [ask("¿Más económicos?"), ...speaker];
  const result = await run(turns);
  assert.ok(result);
  const ev = result.evidence as Evidence;
  ev.batchDigest = inquiryDigest(turns, defaults.history, ev);
  const job = { channel: "MESSENGER", messageId: turns[0].id, conversationId: "test" } as const;
  const check = () => currentBatch(job, turns, new Date(0), ev, defaults.history, +now + 9000);
  assert.equal(check(), turns[0].content);
  turns[1] = bot("Otro producto");
  assert.equal(check(), undefined);
  assert.equal(await refreshResolution(ev, defaults, async () => []), undefined);
  const changed = (await io.currentOptions(ev.products)).map((c) => ({
    ...c,
    unitPriceValue: 150,
    unitPrice: "S/ 150.00",
  }));
  assert.equal(await refreshResolution(ev, defaults, async () => changed), undefined);
});
test("Web respeta medidas y presupuesto aunque una respuesta histórica haya cambiado el producto", async () => {
  const old = { ...bot("Mouse (XX21) a S/ 399.00"), astraReply: false };
  const reply = await run(
    [ask("Muéstrame algo más barato"), old, ask("BUSCO UNA TV DE 43 O 42 PULGADAS CON 400 SOLES")],
    "WEB",
  );
  assert.match(reply?.text ?? "", /TV de 43 o 42 pulgadas/);
  assert.deepEqual(reply?.evidence.products, []);
  const selection = { ...bot("Mira estas opciones"), astraReply: false, webCodes: ["AA58", "AA56", "AA57"] };
  const pick = await run([ask("el segundo"), selection, ask("Parlantes")], "WEB");
  const gone = await run(
    [ask("el segundo"), { ...selection, webCodes: ["AA58", "retirado", "AA57"] }, ask("Parlantes")],
    "WEB",
  );
  assert.equal(gone, undefined);
  assert.deepEqual(
    pick?.evidence.products.map((p) => p.code),
    ["AA56"],
  );
  const more = await run([ask("¿Tienes más?"), selection, ask("Parlantes")], "WEB");
  assert.equal(more?.evidence.products.length, 1);
  assert.match(more?.text ?? "", /AA55/);
});
test("Una consulta en dos mensajes funciona sin pedir un código. Conserva el pie de foto de Astra", async () => {
  assert.equal(recentTurns([bot("N122", true), ...fan], 6).at(-1)?.text, fan[0].content);
  const split = await run([ask("¿Otros modelos?"), ask("Parlantes")]);
  assert.equal(split?.evidence.products.length, 3);
  const answer = await run([
    ask("Tiene más modelos"),
    bot("Foco (N122) a S/ 49.00", true),
    ask("Precio N122"),
  ]);
  assert.match(answer?.text ?? "", /N2020/);
  const noId = clarification(
    "No tengo los códigos",
    { reason: "", history: 0, writer: "", products: [] },
    defaults,
  );
  assert.doesNotMatch(noId ?? "", /código|modelo/i);
  const noPhotos = await run([ask("Más modelos sin fotos"), ...fan]);
  assert.ok(noPhotos?.evidence.products.length);
  assert.ok(noPhotos?.evidence.products.every((p) => !p.photo));
});
test("El historial restaurado evita repetir productos después de varias páginas", async () => {
  const old = { ...ask("Más modelos"), shopping: { query: "parlantes", shown: ["AA55-NEGRO", "AA56"] } };
  const a = await run([ask("Otras opciones"), bot("Parlante Pop (AA57) a S/ 90.00", true), old]);
  assert.deepEqual(
    a?.evidence.products.map((r) => r.code),
    ["AA58"],
  );
  const b = await run([
    ask("¿Otros modelos?"),
    bot("Parlante (AA58) a S/ 160.00"),
    { ...old, shopping: { query: "parlantes", shown: ["AA55-NEGRO", "AA56", "AA57"] } },
  ]);
  assert.deepEqual(b?.evidence.products, []);
  assert.match(b?.text ?? "", /No tengo más modelos/);
});
