import assert from "node:assert/strict";
import test from "node:test";
import { exactTitle, renderBundle } from "./astra-bundle";
import { requests } from "./astra-requests";
import { prepareDraft } from "./astra-decision";
import { channels, defaults, type Evidence } from "./astra-policy";
import { prepareMediaDraft } from "./astra-media";
import { messengerHistory } from "./astra-review";
import { createShopAssistantService, mapAssistantProduct, type AssistantProductRecord } from "./shop-assistant";
import { reviewFacts } from "./super-bot";
import { composeLiveSuperBotReply } from "./super-bot-live-ai";
import { whatsappDraft, type Turn } from "./whatsapp-draft";

const item: AssistantProductRecord = {
  id: "one",
  slug: "colchon",
  code: "N299",
  name: "Colchón inflable para auto",
  category: "Autos",
  brand: null,
  description: null,
  technicalSpecs: "Material PVC\nCapacidad 50 litros",
  localImageUrl: "/uploads/products/test.jpg",
  unitPrice: 65,
  wholesalePrice: 55,
  wholesaleMinQty: 3,
  stockUnits: 12,
  unitsPerBox: null,
  boxPrice: null,
};
const second = { ...item, id: "two", code: "M100", slug: "casa", name: "Colchón de casa", unitPrice: 60, wholesalePrice: 50 };
const single = { ...item, id: "unique", code: "T123", unitPrice: 0.07, wholesalePrice: null };
const inventory = [item, second, single];
const search = createShopAssistantService({
  getBaseData: async () => ({
    categories: [],
    settings: { businessName: "Prueba", currencySymbol: "S/", supportHours: "", messengerUrl: "" },
  }),
  findProductByCode: async (code) => inventory.find((c) => c.code === code) ?? null,
  searchVisibleProducts: async () => inventory,
  getFeaturedProducts: async () => [],
  getCategoryProducts: async () => [],
  getRelatedProducts: async () => [],
});
const findFacts: typeof reviewFacts = (input) =>
  /envíos|ubicación|horario de atención/.test(input.message) ? reviewFacts(input) : search(input);
const compose = async () => assert.fail("the writer cannot change commercial data");
const policy = { ...defaults, corrections: false };
function turn(content: string, i: number): Turn {
  return {
    id: "m" + i,
    direction: "INBOUND",
    senderType: "CUSTOMER",
    messageType: "TEXT",
    content,
    status: "sent",
    createdAt: new Date(Date.now() - 10000 + i),
  };
}
async function draft(channel: (typeof channels)[number], messages: string[], history = 6) {
  const thread = messages.map(turn).reverse();
  let evidence: Evidence | undefined;
  const result = await whatsappDraft(
    { channel, conversationId: "local", messageId: thread[0].id },
    { readThread: async () => thread, enabled: async () => true, findFacts, compose },
    { ...policy, history },
    (e) => {
      evidence = e;
    },
  );
  assert.equal(result.status, 200);
  assert.ok(evidence);
  return { text: result.text, evidence };
}
const questions = ["¿Cuánto cuestan 3 unidades del N299?", "¿Hay stock?", "¿Hacen envíos a Cusco?"];
test("Las consultas incompletas conservan la cotización y piden una sola aclaración sin numerar productos", async () => {
  const reply = await draft("MESSENGER", ["Quiero 3 N299 y 2 XY998 y 1 XX555", "¿Hacen envíos?"]);
  assert.match(reply.text, /165\.00/);
  assert.match(reply.text, /XY998/);
  assert.match(reply.text, /XX555/);
  assert.equal(reply.text.match(/¿Me ayudas a confirmar/g)?.length, 1);
  assert.doesNotMatch(reply.text, /disponibilidad confirmada|No pude confirmar|del producto \d|Total de productos/i);
});
test("Al abrir un borrador anterior no reaparecen avisos numerados ni se pierde la información útil", () => {
  const notices = [
    "No tengo disponibilidad confirmada del producto 1.",
    "No pude confirmar el modelo y la disponibilidad del producto 3. ¿Me indicas el código exacto o una foto?",
    "Hacemos envíos a provincias.",
  ];
  const old: Evidence = { products: [], history: 6, reason: "Aclaración pendiente", writer: "Tienda",
    bundle: { lines: [], notices, complete: false, topics: ["shipping"], bulk: false } };
  for (const tone of ["formal", "natural", "direct"] as const) {
    const answer = renderBundle([], old, { ...policy, tone });
    assert.equal(answer.status, 200);
    assert.match(answer.text, /Hacemos envíos/);
    assert.match(answer.text, tone === "formal" ? /Podría compartirme/ : /Me compartes/);
    assert.equal(answer.text.match(/¿/g)?.length, 1);
    assert.doesNotMatch(answer.text, /producto \d|disponibilidad confirmada|No pude confirmar|código exacto/);
  }
});
for (const channel of channels) {
  test(channel + " answers all parts in one message and consecutive messages", async () => {
    const one = await draft(channel, [questions.join(" ")]);
    const many = await draft(channel, questions);
    assert.equal(one.text, many.text);
    assert.match(one.text, /3 unidades a S\/ 55.00 c\/u. Total S\/ 165.00/);
    assert.match(one.text, /12 unidades/);
    assert.match(one.text, /envíos a todo el Perú/i);
    assert.equal(many.evidence.history, 2);
    assert.doesNotMatch(JSON.stringify(many.evidence), /Cusco/);
    assert.deepEqual(many.evidence.bundle?.topics, ["shipping"]);
    assert.equal(many.evidence.products[0].code, "N299");
    for (const m of [
      ["¿Tienen stock del N299?", "¿Dónde está la tienda?", "¿Cuál es su horario?"],
      ["Stock del N299, dirección y horario"],
    ]) {
      const { text } = await draft(channel, m);
      assert.match(text, /12 unidades/);
      assert.match(text, /Abancay/i);
      assert.match(text, /domingos/i);
    }
  });

  test(channel + " calculates each SKU independently, including corrections, shortages and unique prices", async () => {
    for (const [message, total] of [
      ["Quiero 1 unidad del N299", "65.00"],
      ["Quiero 2 unidades del N299", "130.00"],
      ["Quiero tres unidades del N299", "165.00"],
      ["Precio N299 por 3 und", "165.00"],
      ["N299 x 3", "165.00"],
      ["Quiero 3 unidades del N299. Mejor 2", "130.00"],
      ["3 T123", "0.21"],
    ])
      assert.ok((await draft(channel, [message])).text.includes("Total S/ " + total), message);
    const mixed = await draft(channel, ["Quiero 2 N299 y 1 M100", "¿Hacen envíos?"]);
    assert.match(mixed.text, /N299 .*Colchón inflable para auto.*130\.00/);
    assert.match(mixed.text, /M100 .*60\.00/);
    assert.match(mixed.text, /Total de productos S\/ 190\.00/);
    assert.match(mixed.text, /envíos/);
    assert.deepEqual(mixed.evidence.products.map(p => p.photo),
      ["/api/telegram/product-image/N299", "/api/telegram/product-image/M100"]);
    const revised = await draft(channel, ["Quiero 2 N299", "también 3 M100", "Mejor 4 del N299"]);
    assert.match(revised.text, /Total de productos S\/ 370\.00/);
    const explicit = await draft(channel, ["Quiero 3 unidades del N299 y 2 unidades del M100"]);
    assert.match(explicit.text, /Total de productos S\/ 285\.00/);
    assert.match((await draft(channel, ["3 N299", "Mejor dos unidades"])).text, /Total S\/ 130\.00/);
    const shortage = await draft(channel, ["13 unidades del N299 y 2 M100"]);
    assert.match(shortage.text, /12 unidades.*No hay 13/);
    assert.doesNotMatch(shortage.text, /Total de productos/);
    const unclear = await draft(channel, ["Precio por 3 o 6 unidades del N299"]);
    assert.doesNotMatch(unclear.text, /Total S\//);
    assert.match(unclear.text, /cantidad exacta/i);
  });

  test(channel + " separates verified attributes, human requests and unverified transactions", async () => {
    const r = await draft(channel, [
      "¿Qué material tiene el N299 y qué capacidad tiene?",
      "¿Hay garantía?",
      "¿Hacen envíos?",
    ]);
    assert.match(r.text, /Material PVC/);
    assert.match(r.text, /Capacidad 50 litros/);
    assert.match(r.text, /según la marca/);
    assert.match(r.text, /envíos/);
    const hand = await draft(channel, ["Quiero hablar con una asesora por mi envío"]);
    assert.match(hand.text, /asesora/);
    assert.match(hand.text, /envíos/);
    const delivery = await draft(channel, ["Precio y stock del N299", "¿Cuánto demora el envío a Cusco?", "¿Aceptan Yape?"]);
    assert.match(delivery.text, /plazo de entrega queda por confirmar/);
    assert.match(delivery.text, /Yape/);
    assert.match(delivery.text, /N299/);
    const pay = await draft(channel, ["Ya pagué", "¿Dónde está mi pedido?", "¿Hacen envíos?"]);
    assert.match(pay.text, /verificar el abono en la cuenta.*no vuelvas a pagar/);
    assert.match(pay.text, /verificar el estado del pedido/);
    assert.doesNotMatch(pay.text, /pago confirmado|pedido confirmado|llega mañana/i);
  });
}

test("match individual attributes to the requested SKU and separate receipt, discount and payment questions", async () => {
  const specs = await draft("WEB", ["¿Qué material tiene el N299 y qué capacidad tiene el M100?"]);
  assert.match(specs.text, /N299.*\nMaterial PVC\nM100.*\nCapacidad 50 litros$/);
  const transaction = await draft("MESSENGER", ["Ya realicé el pago", "¿Emiten factura?", "¿Hay descuento?"]);
  assert.match(transaction.text, /verificar el abono en la cuenta/);
  assert.match(transaction.text, /boleta o factura/);
  assert.match(transaction.text, /descuento adicional queda por confirmar/);
  assert.doesNotMatch(transaction.text, /pago confirmado/i);
});

test("late greetings, location variants and requests to return a defective purchase retain the pending task", async () => {
  for (const channel of channels) {
    assert.match((await draft(channel, ["Horario de atención", "Hola buenas tardes"])).text, /domingos/i);
    assert.match((await draft(channel, ["¿Dónde está ubicado?"])).text, /Abancay/);
    assert.match((await draft(channel, ["¿Cómo puedo comprar?"])).text, /cantidad.*recojo.*envío/);
    const failed = await draft(channel, ["Compré una batería", "Ya no funciona", "Quiero que me la cambien", "Por favor"]);
    assert.match(failed.text, /evaluar el cambio.*comprobante/);
    assert.doesNotMatch(failed.text, /S\/|stock|cambio aprobado/i);
  }
});

test("a request for models and shipping lists verified alternatives without adding them up", async () => {
  const cards = [item, second].map((p) => mapAssistantProduct(p, "S/"));
  for (const channel of channels) {
    for (const parts of [
      ["¿Qué modelos de colchones tienen?", "¿Hay envíos?"],
      ["3 unidades de colchones y envío a provincia"],
    ]) {
      const thread = parts.map(turn).reverse();
      let evidence: Evidence | undefined;
      const draft = await whatsappDraft(
        { channel, conversationId: "private", messageId: thread[0].id },
        {
          readThread: async () => thread,
          enabled: async () => true,
          compose,
          findFacts: async (input) =>
            input.message === "envíos" ? reviewFacts(input) : { text: "Modelos", products: cards, catalogGallery: true },
        },
        policy,
        (e) => {
          evidence = e;
        },
      );
      assert.equal(draft.status, 200);
      assert.match(draft.text, /N299.*65\.00|N299.*165\.00/);
      assert.match(draft.text, /M100.*60\.00|M100.*150\.00/);
      assert.match(draft.text, /envíos a todo el Perú/);
      assert.doesNotMatch(draft.text, /Total de productos/);
      assert.doesNotMatch(draft.text, /consulta adicional/);
      assert.ok(evidence);
      assert.equal(renderBundle(cards.slice(1), evidence, policy).status, 422);
    }
  }
});

test("a late catalog request, a dozen and a second question about contact details stay in context", async () => {
  const terms = await draft("MESSENGER", ["¿Me pasas el catálogo?", "Por favor", "Hoy"]);
  assert.match(terms.text, /catálogo/i);
  const dozen = await draft("WHATSAPP", ["Precio por docena del N299"]);
  assert.match(dozen.text, /12 unidades a .*660\.00/);
  const contact = await draft("WEB", ["¿Precio del N299 y número de WhatsApp?"]);
  assert.match(contact.text, /65\.00/);
  assert.match(contact.text, /WhatsApp/i);
});

test("an alternative screen size must still satisfy the customer's price ceiling", async () => {
  const screens = [
    mapAssistantProduct({ ...item, name: "TV 50 pulgadas", unitPrice: 350 }, "S/"),
    mapAssistantProduct({ ...second, name: "TV 43 pulgadas", unitPrice: 600 }, "S/"),
  ];
  const request = { channel: "WEB" as const, message: "Televisor de 42 o 43 pulgadas con 400 soles", recentMessages: [] };
  const deps = { compose, findFacts: async () => ({ text: "Modelos", products: screens, catalogGallery: true }) };
  const none = await prepareDraft(request, deps, policy);
  assert.equal(none.status, 200);
  assert.match(none.text, /presupuesto/);
  assert.equal(none.evidence.products.length, 0);
  const match = await prepareDraft({ ...request, message: request.message.replace("400", "700") }, deps, policy);
  assert.equal(match.status, 200);
  assert.deepEqual(
    match.evidence.products.map((p) => p.code),
    ["M100"],
  );
});

test("the storefront title stays intact and can never match unrelated cards or ambiguous catalog rows", async () => {
  const title = "Proyector y parlante 3 en 1 HD - ZZ81";
  const line = requests(
    {
      channel: "WEB",
      message: "Dame todas las especificaciones y detalles de este producto: " + title + ". ¿Hacen envíos?",
      recentMessages: [],
    },
    policy,
  );
  assert.deepEqual(line?.topics, ["shipping"]);
  assert.deepEqual(line?.lines, [{ query: title, fullDetails: true }]);
  const row = { ...item, externalCode: item.code, name: "(N299) " + title + " (COD;ZZ81)", isVisible: true };
  const load = async () => [row];
  const refresh = async () => [mapAssistantProduct(row, "S/")];
  assert.equal((await exactTitle(title, load, refresh)).contextProductCode, "N299");
  assert.equal((await exactTitle(title.replace("81", "82"), load, refresh)).products, undefined);
  assert.equal((await exactTitle(title, async () => [row, { ...row, id: "other" }], refresh)).products, undefined);
  assert.equal((await exactTitle(title, load, async () => [mapAssistantProduct(second, "S/")])).products, undefined);
});

test("channel referrals, a typo in a greeting and the price question are not separate products", async () => {
  const plan = requests(
    {
      channel: "MESSENGER",
      recentMessages: [],
      pending: ["Hols", "Vengo de Instagram", "Vi su anuncio", "Quiero saber el precio", "Del cargador 4en1"],
      message: "X mayor",
    },
    policy,
  );
  assert.deepEqual(
    plan?.lines.map((l) => l.query),
    ["cargador 4en1"],
  );
  assert.equal(plan?.bulk, true);
  assert.match((await draft("WHATSAPP", ["Hols", "Catálogo"])).text, /catálogo/);
});

test("ambiguous packaging and promotion references ask for the missing evidence before interpreting a category", async () => {
  for (const channel of channels) {
    const box = await draft(channel, ["Precio de la consola de caja azul"]);
    assert.match(box.text, /precio.*etiqueta.*código/);
    assert.equal(box.evidence.products.length, 0);
    const promo = await draft(channel, ["Lo anunciaron a 999 soles, es de 42 pulgadas"]);
    assert.match(promo.text, /disponibilidad.*42 pulgadas.*captura.*código/);
    assert.doesNotMatch(promo.text, /999/);
    const code = await draft(channel, ["Precio de 3 unidades del N299 de caja verde"]);
    assert.match(code.text, /165\.00/);
  }
});

test("summary requested after an adviser response re-reads both products without copying historical amounts", async () => {
  const recentMessages = [
    { role: "user" as const, text: "quiero 2 N299" },
    { role: "assistant" as const, text: "S/ 999" },
    { role: "user" as const, text: "también 3 M100" },
    { role: "assistant" as const, text: "S/ 999" },
  ];
  const result = await prepareDraft(
    { channel: "WEB", message: "quiero hacer el pedido", recentMessages },
    { findFacts, compose },
    policy,
  );
  assert.equal(result.status, 200);
  assert.match(result.text, /Total de productos S\/ 280\.00/);
  assert.doesNotMatch(result.text, /999/);
  const cards = [item, second].map((p) => mapAssistantProduct(p, "S/"));
  const refreshed = renderBundle(
    [{ ...cards[0], unitPriceValue: 70, unitPrice: "S/ 70.00" }, cards[1]],
    result.evidence,
    policy,
  );
  assert.equal(refreshed.status, 200);
  assert.match(refreshed.text, /290\.00/);
  assert.equal(renderBundle(cards.slice(1), result.evidence, policy).status, 422);
  assert.equal(renderBundle(cards.reverse(), result.evidence, policy).status, 422);
});

test("unknown codes, model changes and unavailable technical fields cannot silently turn into a quote for another product", async () => {
  const one = await draft("WEB", ["Quiero 2 N299", "Mejor el M100, ¿tiene batería?", "¿Dónde queda la tienda?"]);
  assert.match(one.text, /M100/);
  assert.doesNotMatch(one.text, /N299/);
  assert.match(one.text, /Pendiente de verificar/);
  assert.match(one.text, /Abancay/);
  const missing = await draft("WHATSAPP", ["Quiero 3 N299 y 2 XY998", "¿Hacen envíos?"]);
  assert.match(missing.text, /XY998/);
  assert.match(missing.text, /165\.00/);
  assert.doesNotMatch(missing.text, /Total de productos/);
  assert.match(missing.text, /envíos/);
});

test("do not resurrect answered, deleted or disabled history. Discard a batch edited while drafting", async () => {
  const question = turn("¿Dónde queda la tienda?", 2);
  const prior = turn("3 N299", 0);
  const answered = { ...turn("Listo", 1), direction: "OUTBOUND" as const, senderType: "AGENT" as const };
  const target = { channel: "WEB" as const, conversationId: "test", messageId: question.id };
  for (const thread of [
    [question, answered, prior],
    [question, { ...prior, status: "deleted" }],
    [question, { ...prior, status: "failed" }],
  ]) {
    const r = await whatsappDraft(
      target,
      { enabled: async () => true, readThread: async () => thread, findFacts: reviewFacts, compose },
      policy,
    );
    assert.equal(r.status, 200);
    assert.match(r.text, /Abancay/);
    assert.doesNotMatch(r.text, /N299|165/);
  }
  const zero = await whatsappDraft(
    target,
    { enabled: async () => true, readThread: async () => [question, prior], findFacts: reviewFacts, compose },
    { ...policy, history: 0 },
  );
  assert.equal(zero.status, 200);
  assert.doesNotMatch(zero.text, /N299|165/);
  let reads = 0;
  const updated = await whatsappDraft(
    target,
    {
      enabled: async () => true,
      readThread: async () => [question, ++reads === 1 ? prior : { ...prior, content: "2 N299" }],
      findFacts,
      compose,
    },
    policy,
  );
  assert.equal(updated.status, 409);
});

test("Messenger pagination keeps an adviser reply between customer turns", async () => {
  const row = {
    id: "9",
    contactInboxId: "1",
    createdAt: new Date().toISOString(),
    messageType: "incoming" as const,
    text: "¿Dónde queda la tienda?",
    deletedAt: null,
    sendError: null,
  };
  const history = await messengerHistory({ data: [row], nextCursor: "1" }, 6, async () => ({
    data: [
      { ...row, id: "8", messageType: "outgoing" as const, text: "Respuesta" },
      { ...row, id: "7", text: "3 N299" },
    ],
    nextCursor: null,
  }));
  assert.equal(history[1].direction, "OUTBOUND");
});

test("the free text writer cannot insert ungrounded amounts, swaps, payment or delivery promises", async () => {
  const facts = { text: "Tarifas verificadas", products: [item, second].map((c) => mapAssistantProduct(c, "S/")) };
  for (const text of [
    "El envío es gratis y llega mañana.",
    "Ya confirmamos tu pago y tu pedido.",
    "N299 vale 999 soles.",
    "N299 a S/ 55.00 por una unidad.",
    "N299 cuesta S/ 60.00 y M100 S/ 65.00.",
    "Quedan 99 unidades.",
    "Sí, ya recibimos el depósito.",
    "Visita https://example.invalid",
  ]) {
    const reply = await composeLiveSuperBotReply(
      { message: "precio", verifiedReply: facts, textOnlyDraft: true },
      {
        enabled: true,
        apiKey: "local",
        fetchImpl: async () =>
          Response.json({
            status: "completed",
            output_text: JSON.stringify({
              text,
              language: "es-PE",
              productCodes: ["N299", "M100"],
            }),
          }),
      },
    );
    assert.equal(reply, facts, text);
  }
});

test("multi-part voice notes and captions use the same checked quantities and policy as text", async () => {
  const card = mapAssistantProduct(item, "S/");
  for (const channel of ["MESSENGER", "WHATSAPP"] as const)
    for (const kind of ["image", "audio"] as const) {
      const question = questions.join(" ");
      const result = await prepareMediaDraft(
        {
          channel,
          conversationId: "local",
          messageId: "42",
          message: question,
          recentMessages: [],
          source: { id: "42", media: { kind, id: "file" } },
          caption: kind === "audio" ? "" : question,
        },
        policy,
        { findFacts, compose },
        {
          download: async () => Buffer.from("local"),
          transcribe: async () => question,
          lookup: async (code) => (code === "N299" ? card : null),
          identify: async () => ({ status: "matched" as const, confidence: 0.96, reason: null, product: card }),
        },
      );
      assert.equal(result.status, 200);
      assert.equal(result.evidence.medium, kind);
      assert.match(result.text, /Total S\/ 165\.00/);
      assert.match(result.text, /12 unidades/);
      assert.match(result.text, /envíos/);
    }
});
