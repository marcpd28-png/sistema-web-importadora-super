import assert from "node:assert/strict";
import test from "node:test";
import { defaults, type Evidence } from "./astra-policy";
import { chooseText, refreshResolution, resolveSales } from "./astra-sales-resolution";
import { normalizeRequest } from "./astra-sales-context";
import { catalogPhotoUrls } from "./telegram-product-image";
import type { Turn } from "./whatsapp-draft";
import { deliveryPhotos, quotedDraft } from "./astra-product-delivery";
import { currentBatch, verifiedText } from "./astra-dispatch";
import { inquiryDigest } from "./astra-sales-context";
import { clarification, serviceInquiry, delayedDelivery, quotationQuery } from "./astra-inquiry-routing";

type Entry = Parameters<typeof chooseText>[2][number];
const rows = [
  "Foco ventilador LED",
  "Foco ventilador blanco",
  "Foco ventilador con control",
  "Foco ventilador calefactor",
  "JBL parlante CHARGE 6 azul",
  "Mini robot Loona",
].map(
  (name, i) =>
    ({
      id: "item" + i,
      code: "TT" + (20 + i),
      name,
      stockUnits: 8,
      unitPrice: 50,
      isVisible: true,
      category: "Hogar",
    }) as unknown as Entry,
);
const cards = rows.map((r) => ({
  ...r,
  unitPrice: "S/ 50.00",
  unitPriceValue: 50,
  catalogPhotos: catalogPhotoUrls(r.code, { localImageUrl: "/uploads/products/" + r.code + ".png" }),
}));
const io = {
  identities: async () => rows,
  currentOptions: async (rs: Entry[]) => rs.map((r) => cards.find((c) => c.id === r.id)),
  observePhoto: async () => null,
} as unknown as NonNullable<Parameters<typeof resolveSales>[4]>;
const inbound = (content: string): Turn => ({
  id: "2",
  createdAt: new Date(),
  senderType: "CUSTOMER",
  direction: "INBOUND",
  messageType: "TEXT",
  content,
  status: "sent",
});
test("Resuelve nombres en distinto orden y adjunta imágenes sin petición explícita", async () => {
  for (const content of [
    "Foco ventilador",
    "Buenas, precio del foco ventilador",
    "precio de ventilador foco",
  ]) {
    const r = await resolveSales("MESSENGER", "1", [inbound(content)], defaults, io);
    assert.ok(r);
    assert.deepEqual(
      r.evidence.products.map((p) => p.code),
      ["TT20", "TT21", "TT22"],
    );
    assert.ok(r.evidence.products.every((p) => p.photo));
    assert.match(r.text, /TT22/);
  }
});
test("Una cantidad partida retoma una oferta reciente y conserva los dos mensajes para la validación", async () => {
  const offer = await resolveSales("MESSENGER", "1", [inbound("TT21")], defaults, io);
  const turns: Turn[] = [
    { ...inbound("unidades"), createdAt: new Date(Date.now() - 8000) },
    { ...inbound("3"), id: "1", createdAt: new Date(Date.now() - 9000) },
    { ...inbound(offer!.text), id: "0", direction: "OUTBOUND", senderType: "AGENT", astraReply: true,
      createdAt: new Date(Date.now() - 10000) },
  ];
  const reply = await resolveSales("MESSENGER", "1", turns, defaults, io);
  assert.match(reply!.text, /TT21.*3 unidades.*150\.00/);
  const ev = reply!.evidence;
  ev.batchDigest = inquiryDigest(turns, defaults.history, ev);
  const check = () => currentBatch({ channel: "MESSENGER", conversationId: "1", messageId: "2" },
    turns, new Date(0), ev, defaults.history);
  assert.equal(check(), "3 unidades");
  turns[1].content = "4";
  assert.equal(check(), undefined);
  turns[2].astraReply = false;
  assert.equal(await resolveSales("MESSENGER", "1", turns, defaults, io), undefined);
});
test("WhatsApp prepara las fotos por nombre y recupera borradores sin foto sin activar envíos", async () => {
  const r = await resolveSales("WHATSAPP", "1", [inbound("precio de ventilador foco")], defaults, io);
  assert.ok(r);
  assert.deepEqual(r.evidence.products.map(p => p.photo), cards.slice(0, 3).map(c => c.catalogPhotos[0]));
  const cached = { ...r.evidence, products: r.evidence.products.map(p => ({ ...p, photo: null })) };
  const refresh = (ev: Evidence, enabled = true) =>
    refreshResolution(ev, { ...defaults, matchPhoto: enabled }, io.currentOptions);
  assert.deepEqual((await refresh(cached))?.evidence.products, r.evidence.products);
  assert.ok((await refresh(cached, false))?.evidence.products.every(p => !p.photo));
  assert.ok((await refresh({ ...cached, photoIntent: "avoid" }))?.evidence.products.every(p => !p.photo));
});
test("La petición de fotos se limita a las referencias de la última respuesta", async () => {
  const prev = {
    ...inbound("TT22 a S/ 49. TT21 a S/ 59. TT20 a S/ 79."),
    id: "1",
    direction: "OUTBOUND" as const,
    senderType: "AGENT" as const,
    astraReply: true,
  };
  const r = await resolveSales(
    "MESSENGER",
    "1",
    [inbound("Quisiera ver en imagen los 3 modelos"), prev],
    defaults,
    io,
  );
  assert.deepEqual(
    r?.evidence.products.map((p) => p.code),
    ["TT22", "TT21", "TT20"],
  );
  assert.equal(r?.evidence.photoIntent, "request");
});
test("Un error en la palabra Charge no cambia el número del modelo", () => {
  const match = (s: string) => chooseText(normalizeRequest(s), "", rows, 3)?.groups[0].codes;
  assert.deepEqual(match("Hola, cuentas con el JBL Chatge 6 ? Cual es su precio ?"), ["TT24"]);
  assert.equal(match("JBL Chatge 5"), undefined);
  assert.equal(match("JBL Chatge 6 más el precio de mi televisor"), undefined);
});
test("La foto sale de la referencia vigente, incluso si el borrador no trae imagen", async () => {
  const ev: Evidence = {
    reason: "consulta",
    history: 1,
    writer: "qa",
    products: cards
      .slice(0, 3)
      .map((c) => ({ id: c.id, code: c.code, name: c.name, price: c.unitPrice, photo: null })),
  };
  const load = (async () => cards) as unknown as NonNullable<Parameters<typeof deliveryPhotos>[4]>;
  const res = await deliveryPhotos(ev, defaults, "¿Cuánto cuestan?", "TT21 S/ 50. TT22 S/ 50.", load);
  assert.deepEqual(
    res.map((r) => r.code),
    ["TT21", "TT22"],
  );
  assert.equal(res[0].url, cards[1].catalogPhotos[0]);
  assert.deepEqual(await deliveryPhotos(ev, defaults, "Solo texto", "TT22", load), []);
  assert.deepEqual(await deliveryPhotos(ev, defaults, "Precio", "TT222", load), []);
  assert.deepEqual(await deliveryPhotos(ev, defaults, "Precio", "TT22-BLUE a S/ 50.", load), []);
  assert.deepEqual(await deliveryPhotos(ev, { ...defaults, matchPhoto: false }, "Precio", "TT22", load), []);
  const bad = (async () => [
    { ...cards[2], artwork: { conflict: true } },
    { ...cards[1], catalogPhotos: cards[0].catalogPhotos },
  ]) as unknown as typeof load;
  assert.deepEqual(await deliveryPhotos(ev, defaults, "Precio", "TT21 TT22", bad), []);
});
test("La foto de una respuesta redactada requiere el código citado y la ficha vigente", async () => {
  const ev: Evidence = {
    reason: "consulta", history: 1, writer: "qa",
    products: cards.slice(0, 2).map(c => ({
      id: c.id, code: c.code, name: c.name, stock: c.stockUnits, price: c.unitPrice, photo: null,
    })),
  };
  const lookup = (text: string, draft = ev) => quotedDraft(draft, text, defaults, io.currentOptions);
  const verified = await lookup("TT21 a S/ 50.");
  assert.deepEqual(verified?.products.map(p => p.photo), [null, cards[1].catalogPhotos[0]]);
  assert.equal(await lookup("¿El TT210?"), ev);
  assert.equal(await lookup("TT21-BLUE a S/ 50."), ev);
  assert.equal((await lookup("TT21", { ...ev, photoIntent: "avoid" }))?.quotedPhotos, undefined);
  assert.equal(await lookup("TT21", { ...ev, products: ev.products.map(p => ({ ...p, price: "S/ 49" })) }), undefined);
});
test("Web toma el modelo seleccionado, sin adivinarlo ni aceptar un código inexistente", async () => {
  const ask = (productContextCode: string) =>
    resolveSales("WEB", "1", [{ ...inbound("Precio de este producto"), productContextCode }], defaults, io);
  assert.equal((await ask("TT21"))?.evidence.products[0].photo, cards[1].catalogPhotos[0]);
  assert.equal(await ask("ZZ98"), undefined);
});
test("Los contactos verificados son distintos de reclamar una operación", () => {
  assert.match(serviceInquiry("Buenas tardes algun numero para pedido")!, /WhatsApp/);
  assert.match(serviceInquiry("Cómo puedo contactar con el área técnica o reclamos")!, /libro-reclamaciones/);
  assert.equal(serviceInquiry("reclamo sobre mi pago"), undefined);
  assert.equal(delayedDelivery("Compré en la mañana y aún no me llega"), true);
  assert.equal(delayedDelivery("Compré, ya pagué y aún no me llega"), false);
  const ev = { products: [], reason: "", history: 0, writer: "" };
  for (const raw of [
    "Quiero una asesora",
    "cancela mi pedido",
    "ya pagué",
    "reclamo",
    "necesito un humano",
    "quiero hablar con un agente",
  ])
    assert.equal(clarification(raw, ev, defaults), undefined);
  assert.match(clarification("quiero fotos", ev, defaults)!, /producto/);
});
test("La consulta comercial no expone datos de facturación ni admite operaciones", () => {
  assert.equal(
    quotationQuery("Deseo una cotización formal RUC 00000000000 / wsp 000000000"),
    "deseo una cotizacion formal",
  );
  assert.equal(quotationQuery("Ya pagué mi cotización formal RUC 00000000000"), undefined);
  assert.equal(quotationQuery("cotización formal RUC 00000000000 / wsp 000 000 000"), "cotizacion formal");
  assert.equal(quotationQuery("cotización formal RUC 00000000000 / confirmar pedido"), undefined);
});
test("Orienta la falla posterior a la compra sin ofrecer una venta ni aprobar cambios", async () => {
  const msg = "Hola. Compré tres audífonos. El izquierdo prende y se conecta pero no se escucha.";
  for (const ch of ["WEB", "MESSENGER"] as const) {
    const r = await resolveSales(ch, "1", [inbound(msg)], defaults, io);
    assert.match(r?.text ?? "", /audífono izquierdo.*\/posventa.*evaluación técnica/);
    assert.doesNotMatch(r?.text ?? "", /S\/|aprobado|aprobada/);
    assert.deepEqual(r?.evidence.products, []);
  }
  for (const suffix of [
    " Quiero una asesora",
    " Estoy pidiendo un reembolso",
    " ¿cuánto cuesta otro?",
    " mi DNI 00000000",
  ]) {
    assert.equal(serviceInquiry(msg + suffix), undefined);
  }
  assert.equal(serviceInquiry("El parlante no suena, quiero comprar otro"), undefined);
  assert.equal(serviceInquiry("Compré un power band y no funciona. ¿Lo puedo cambiar?"), undefined);
});
test("Una captura tras solicitar la referencia del envío conserva el contexto y no va al reconocimiento de productos", async () => {
  const previous = {
    ...inbound("Para revisar el despacho necesito el número de pedido"),
    direction: "OUTBOUND" as const,
    senderType: "AGENT" as const,
    id: "1",
  };
  const photo = {
    ...inbound("El cliente compartió una imagen"),
    media: { kind: "image" as const, id: "99" },
    createdAt: new Date(Date.now() - 8000),
  };
  const noVision = {
    ...io,
    observePhoto: async () => assert.fail("No se debe procesar la captura como foto de producto"),
  };
  const turns = [photo, previous];
  const result = await resolveSales("MESSENGER", "1", turns, defaults, noVision);
  assert.match(result?.text ?? "", /equipo de despachos/);
  const ev = result!.evidence;
  ev.batchDigest = inquiryDigest(turns, 6, ev);
  const raw = currentBatch(
    { channel: "MESSENGER", conversationId: "1", messageId: photo.id },
    turns,
    new Date(0),
    ev,
    6,
  )!;
  assert.equal(await verifiedText(ev, defaults, raw), result?.text);
  assert.equal(
    (
      await resolveSales(
        "MESSENGER",
        "1",
        [{ ...inbound("Es el consolidado de 5 productos"), id: "3" }, ...turns],
        defaults,
        noVision,
      )
    )?.text,
    result?.text,
  );
  assert.equal(
    await resolveSales("MESSENGER", "1", [inbound("Ya pagué"), previous], defaults, noVision),
    undefined,
  );
  assert.equal(
    (await resolveSales("MESSENGER", "1", [inbound("Es el consolidado de 5 productos")], defaults, noVision))
      ?.evidence.resolution,
    undefined,
  );
});
test("Enviar el catálogo no implica cotizar un reparto", async () => {
  const res = await resolveSales(
    "MESSENGER",
    "1",
    [inbound("Buenas noches agradecería tu envío de catálogo")],
    defaults,
    io,
  );
  assert.match(res?.text ?? "", /Enviar pedido/);
  assert.doesNotMatch(res?.text ?? "", /delivery|cobertura/);
});
test("Tabletas grandes conserva las medidas en mensajes separados, sin confundir memoria con pulgadas", async () => {
  const screens = [
    'Pantalla interactiva 22"',
    'Pantalla interactivo Android 28"',
    "Pantalla interactiva de 32GB 12 pulgadas",
  ].map((name, i) => ({ ...rows[i], name }));
  const deps = {
    ...io,
    identities: async () => screens,
    currentOptions: async (rs: Entry[]) =>
      rs.map((r) => ({ ...cards.find((c) => c.id === r.id), name: r.name })),
  } as unknown as typeof io;
  const history = [
    {
      ...inbound("¿Qué medidas buscas?"),
      direction: "OUTBOUND" as const,
      senderType: "BOT" as const,
      astraReply: true,
      id: "10",
    },
    { ...inbound("Quisiera información de tableta gigantes"), id: "8" },
  ];
  const latest = [inbound("Me das el precio de los 3"), { ...inbound("Hay de 22, 28 y 32 no?"), id: "4" }];
  const r = await resolveSales("MESSENGER", "1", [...latest, ...history], defaults, deps);
  assert.match(r?.text ?? "", /TT20[\s\S]*TT21[\s\S]*32 pulgadas no tengo disponibilidad/);
  assert.equal(r?.evidence.products.filter((c) => c.photo).length, 2);
  assert.equal(await resolveSales("MESSENGER", "1", latest, defaults, deps), undefined);
  assert.equal(
    await resolveSales("WEB", "1", [inbound("Tablets gigantes 22 y 28 con presupuesto 70")], defaults, deps),
    undefined,
  );
});
