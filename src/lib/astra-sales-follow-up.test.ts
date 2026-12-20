import assert from "node:assert/strict";
import test from "node:test";
import { defaults, channels } from "./astra-policy";
import { inquiryDigest, modelQuestion, protectedInquiry } from "./astra-sales-context";
import { currentBatch, verifiedText } from "./astra-dispatch";
import { refreshResolution, resolveSales } from "./astra-sales-resolution";
import { mapAssistantProduct } from "./shop-assistant";
import { stockAlternatives } from "./astra-stock-alternative";
import type { Turn } from "./whatsapp-draft";
import type { WebOrder } from "./web-order";

function product(code: string, name: string, stockUnits = 9, field = "", value = "") {
  return {
    code, id: code, name, slug: code.toLowerCase(), category: "Hogar", unitPrice: 30,
    wholesaleMinQty: 3, wholesalePrice: 25, boxPrice: null, unitsPerBox: null, brand: null,
    description: null, externalCode: null, localImageUrl: null as string | null, isVisible: !!stockUnits, stockUnits,
    technicalSpecs: field ? "- **" + field + ":** " + value : null,
    specifications: field ? [{ name: field, value }] : [],
  };
}
const robot = product("R10", "SQ MINI ROBOT INTELIGENTE Eilik", 0);
const solar = product("V10", "Ventilador con panel solar R-10", 0);
const hat = product("V11", "Ventilador sombrero con panel solar");
const stand = product("V12", 'Ventilador Chen 16" C39', 7, "Montaje", "Pedestal");
const tripod = product("T11", "Palo selfie trípode gimbal con sensor", 5, "Seguimiento", "Facial y de objetos");
const tablet = product("A22", "Estación de energía", 5, "Incluye", "Una batería y un panel solar");
const catalog = [robot, solar, hat, stand, tripod, tablet, product("R11", "SQ Mini robot inteligente EMO1"),
  product("T10", "Trípode con seguimiento facial", 0), product("T12", "Trípode sin seguimiento"),
  product("C10", "Alexa Echo Pop Kids tema dibujos"), product("C11", "Alexa Echo Dot 5ta generación Kids"),
  product("C12", "Funda para Alexa Echo Dot Kids"), product("V13", "Foco ventilador de techo con luz"),
  product("V14", "Foco ventilador de techo con control", 0)];
const card = (row: typeof robot) => ({ ...mapAssistantProduct(row, "S/"), published: "Catálogo vigente",
  catalogPhotos: ["/api/telegram/product-image/" + row.code] });
function turn(content: string, bot = false, extra: Partial<Turn> = {}): Turn {
  return { id: bot ? "out" : "in", content, messageType: "TEXT", senderType: bot ? "AGENT" : "CUSTOMER",
    astraReply: bot, direction: bot ? "OUTBOUND" : "INBOUND", status: "sent",
    createdAt: new Date(Date.now() - (bot ? 20000 : 5000)), ...extra };
}
const ask = (q: string, prev: Turn[] = [], items = catalog, channel: typeof channels[number] = "MESSENGER") =>
  resolveSales(channel, "test", [turn(q), ...prev], defaults, {
    identities: async () => items,
    currentOptions: async rows => rows.map(row => card(items.find(r => r.id === row.id)!)),
    observePhoto: async () => assert.fail("No se debe volver a analizar la imagen"),
  });
const offer = (row: typeof robot) =>
  turn("El producto del video es " + row.name + ". Por ahora no está disponible. ¿Te muestro una alternativa similar?", true);
const old = turn("Ventilador Chen (V12) a S/ 2.00 por unidad.\n¿Cuántas unidades necesitas?", true);

for (const channel of channels) test(channel + " acepta una alternativa y conserva la cantidad al cotizar", async () => {
  const choice = await ask("Sí está bien", [offer(robot)], catalog, channel);
  assert.match(choice!.text, /Eilik.*\n.*R11.*30\.00.*\n¿Te sirve/);
  const two = await ask("sí, quiero dos", [turn(choice!.text, true)], catalog, channel);
  assert.match(two!.text, /R11.*2 unidades.*60\.00/);
  assert.match((await ask("Uno", [old], catalog, channel))!.text, /V12.*1 unidad.*30\.00/);
  assert.match((await ask("Unidades", [turn("3"), old], catalog, channel))!.text, /V12.*3 unidades.*75\.00/);
  assert.match((await ask("Ya está disponible en la tienda?", [old], catalog, channel))!.text, /confirmar.*local.*\n.*V12/);
});

test("No convierte una aprobación fuera de contexto, una queja o una referencia ambigua en venta", async () => {
  for (const last of [{ ...offer(robot), astraReply: false }, { ...offer(robot), status: "failed" },
    { ...offer(robot), createdAt: new Date(Date.now() - 920000) }, turn(offer(robot).content),
    turn("No disponible. ¿Te muestro una alternativa similar?", true)])
    assert.equal(await ask("Sí", [last]), undefined);
  for (const q of ["no", "sí ya pagué", "hablar con un asesor", "reclamo", "cancelar", "dame otra con descuento"])
    assert.equal((await ask(q, [offer(robot)]))?.evidence.products.length ?? 0, 0);
  assert.equal(await ask("Sí", [offer(robot)], [...catalog, product("R20", robot.name)]), undefined);
  assert.equal(protectedInquiry("Hablar con un asesor"), true);
  assert.match((await ask("sí", [offer(robot)], catalog.map(r => r === robot ? product("R10", robot.name) : r)))!.text, /R10/);
});

test("Nunca sustituye un ventilador solar por un sombrero ni inventa seguimiento facial", async () => {
  assert.equal(stockAlternatives(solar, catalog).some(row => row.code === hat.code), false);
  const fan = await ask("Sí", [offer(solar)]);
  assert.match(fan!.text, /pedestal.*panel solar.*\n.*V12/);
  assert.doesNotMatch(fan!.text, /V11/);
  const standOffer = await ask("Sí por favor qué otro modelo tienes por favor", [offer(catalog[7])]);
  assert.match(standOffer!.text, /seguimiento facial.*\n.*T11/);
  assert.equal(await refreshResolution(standOffer!.evidence, defaults, async () =>
    [{ ...card(tripod), technicalSpecs: "" }]), undefined);
  assert.equal(await refreshResolution(fan!.evidence, defaults, async () =>
    [{ ...card(stand), stockUnits: 0 }]), undefined);
  const mini = product("F13", "Mini ventilador con gancho modelo B");
  const previous = turn("Mini ventilador (F13) · S/ 25.00 por unidad · Queda 1 unidad", true);
  assert.match((await ask("Más grande", [previous], [...catalog, mini]))!.text, /gancho.*pedestal.*\n.*V12/);
});

test("Distingue Echo Pop y Dot, y envía fotos solo de la lista ofrecida y con stock actual", async () => {
  const kids = await ask("Precio del Alexa Kids");
  assert.deepEqual(kids!.evidence.products.map(p => p.code), ["C10", "C11"]);
  for (const [q, code] of [["el pop", "C10"], ["el echo dot", "C11"]])
    assert.deepEqual((await ask(q, [turn(kids!.text, true)]))!.evidence.products.map(p => p.code), [code]);
  const previous = turn("Ventilador (V12) · S/ 12.00 por unidad.\nFoco (V13) · S/ 11.00 por unidad.\nFoco (V14) · S/ 10.00 por unidad.\n¿Qué modelo te interesa?", true);
  const result = await ask("Foto", [turn("Quisiera ver en imagen los 3 modelos"), previous]);
  assert.deepEqual(result!.evidence.products.map(p => p.code), ["V12", "V13"]);
  assert.match(result!.text, /solo pude verificar/);
  assert.ok(result!.evidence.products.every(p => p.photo?.endsWith(p.code)));
  assert.equal(await refreshResolution(result!.evidence, defaults, async () => [card(stand), { ...card(catalog[12]), catalogPhotos: [] }]), undefined);
});

test("Un cambio explícito a Alexa Kids después de cotizar otro producto no reutiliza fotos de la consulta anterior", async () => {
  const album = turn("", false, { messageType: "IMAGE", media: { kind: "image", id: "anterior" } });
  const result = await ask("PRECIO DEL ALEXA KIDS", [
    turn("Luz para auto (L55) · S/ 20.00 por unidad. Quedan 12 unidades.\nNo tengo disponibilidad confirmada del producto 2.", true),
    turn("Y el otro"), album,
  ]);
  assert.deepEqual(result?.evidence.products.map(p => p.code), ["C10", "C11"]);
  assert.equal(result?.evidence.medium, undefined);
});

test("Omite la consola con foto en conflicto antes de elegir una alternativa y verifica también la sustituta", async () => {
  const visor = product("G15", "Virtual reality helmet G15", 0);
  const conflict = { ...product("N88", "Consola de videojuegos M8", 2, "Incluye", "Consola y dos mandos"),
    localImageUrl: "/uploads/products/erp-n88-ac5a04f80643.webp", unitPrice: 20 };
  const next = product("C88", "Consola de videojuegos X2 Ultra", 3, "Incluye", "Consola y dos mandos");
  const items = [visor, conflict, next, product("A15", "Cable para consola de videojuegos")];
  for (const q of ["Otra opción es para mi hijo para que juegue", "Otra opción para jugar"]) {
    const result = await ask(q, [offer(visor)], items);
    assert.deepEqual(result?.evidence.products.map(p => p.code), ["C88"]);
    assert.match(result!.text, /alternativa al visor.*consola con mandos/);
    assert.equal(await refreshResolution(result!.evidence, defaults, async () =>
      [{ ...card(next), artwork: { conflict: true, note: "En revisión" } }]), undefined);
  }
  const plain = await ask("Consolas de videojuegos", [], items);
  assert.deepEqual(plain?.evidence.products.map(p => p.code), ["C88"]);
  assert.equal((await ask("Otra opción para jugar", [offer(robot)], items))?.evidence.products.length ?? 0, 0);
});

test("El precio de un código ya cotizado sigue disponible sin repetir la presentación dudosa, enviar foto o enlazar la compra", async () => {
  const row = { ...product("N88", "Consola M8 verde", 5), localImageUrl: "/uploads/products/erp-n88-ac5a04f80643.webp" };
  const previous = turn("Consola M8 verde (N88) a S/ 12.00 por unidad.\n¿Cuántas unidades te gustaría llevar?", true);
  const resolve = async (messages: Turn[]) =>
    resolveSales("MESSENGER", "test", messages, defaults, {
      identities: async () => [row],
      currentOptions: async () => [{ ...card(row), imageUrl: "/m8.webp", artwork: { conflict: true, note: "En revisión" } }],
      observePhoto: async () => null,
    });
  for (const messages of [[turn("1"), previous], [turn("???"), turn("1"), previous]]) {
    const quote = await resolve(messages);
    assert.match(quote!.text, /verificar la presentación.*\(N88\) · 1 unidad.*Total S\/ 30\.00/);
    assert.equal(quote!.evidence.products[0].photo, null);
    const delivery = await resolve([turn("envío"), turn(quote!.text, true), ...messages]);
    assert.match(delivery!.text, /verificar la presentación.*\(N88\) · 1 unidad.*Subtotal S\/ 30\.00/);
    assert.doesNotMatch(quote!.text + delivery!.text, /verde|https?:|carrito/i);
  }
});

test("Recupera el modelo confirmado en una cotización previa sin asumir una compra ni confundir dos productos", async () => {
  const offer = turn("Ventilador Chen C39 (V12) a S/ 12.00 por unidad.\n¿Es el modelo que buscas?", true);
  const chosen = await ask("Sí ese deseo", [offer]);
  assert.match(chosen!.text, /V12.*30\.00.*\n¿Cuántas/);
  const qty = await ask("3", [turn(chosen!.text, true)]);
  assert.match(qty!.text, /V12.*3 unidades.*75\.00/);
  assert.equal((await ask("Sí ese deseo", [{ ...offer, astraReply: false }]))?.evidence.products.length ?? 0, 0);
  assert.equal((await ask("Sí ese deseo pero de otro color", [offer]))?.evidence.products.length ?? 0, 0);
  const previous = turn("Por ahora está agotado.\nComo alternativa tengo en stock Ventilador (V12) a S/ 25.00 por unidad.\n¿Te gustaría conocer más sobre esta opción?", true);
  assert.match((await ask("Y este q precio", [previous]))!.text, /V12.*30\.00/);
  const pair = turn("Uno (V11) a S/ 25.00 por unidad.\n" + previous.content, true);
  assert.equal((await ask("Y este q precio", [pair]))?.evidence.products.length ?? 0, 0);
  assert.match((await ask("Marca Amazon", [turn(modelQuestion, true)]))!.text, /Qué producto de esa marca/);
});

test("Una consulta antigua no contamina los envíos a provincia ni sirve para adivinar un precio", async () => {
  const previous = turn("Modelo anterior", false, { id: "old", createdAt: new Date(Date.now() - 7200000) });
  const quote = await ask("Precio con delivery", [previous]);
  assert.equal(quote!.evidence.products.length, 0);
  assert.match(quote!.text, /Qué producto.*distrito o ciudad/);
  const message = turn("Hacen envío a provincia");
  const info = await ask(message.content, [previous]);
  const job = { channel: "MESSENGER" as const, messageId: message.id, conversationId: "test" };
  const ev = info!.evidence;
  const batch = [message, previous];
  ev.batchDigest = inquiryDigest(batch, defaults.history, ev);
  const run = () => currentBatch(job, batch, new Date(0), ev, defaults.history, message.createdAt.getTime() + 8000);
  assert.equal(run(), message.content);
  assert.equal(await verifiedText(ev, defaults, run()!), info!.text);
  previous.content = "Ya pagué";
  assert.equal(run(), undefined);
  ev.batchDigest = inquiryDigest(batch, defaults.history, ev);
  assert.notEqual(run(), message.content);
  previous.content = "Quiero dos";
  previous.createdAt = new Date(message.createdAt.getTime() - 12000);
  ev.batchDigest = inquiryDigest(batch, defaults.history, ev);
  assert.notEqual(run(), message.content);
});

test("Máquina de hielo conserva el equipo y descarta moldes, trituradoras, repuestos y modelos agotados", async () => {
  const items = [product("M01", "Molde para hielo"), product("M02", "Trituradora de hielo"),
    product("M03", "Cooler para celular hielo"), product("M04", "Máquina de hacer hielo RAF", 0),
    product("M05", "Máquina para hacer hielo repuesto filtro"), product("M06", "Máquina para hacer hielo TX-H334")];
  for (const q of ["Información sobre la máquina de hielo costo", "Máquina para hacer hielo", "Precio de la fabricadora de hielo"]) {
    const answer = await ask(q, [], items);
    assert.deepEqual(answer?.evidence.products.map(p => p.code), ["M06"]);
    assert.match(answer!.text, /TX-H334.*30\.00.*\n¿Cuántas/);
    assert.match((await ask("una", [turn(answer!.text, true)], items))!.text, /M06.*Total/);
  }
  for (const q of ["máquina de hielo RAF", "máquina de hielo de 2 litros", "molde de hielo"])
    assert.ok(!(await ask(q, [], items))?.evidence.products.some(p => p.code === "M06"));
});

test("Recupera las variantes verificadas de Echo Dot Kids y acepta un diseño sin prometer video", async () => {
  const prev = turn("Alexa Echo Dot Kids esférico a S/ 89.00 por unidad. Diseños disponibles según catálogo, búho, dragón.\n¿Cuántas unidades necesitas?", true);
  const items = [product("A10", "Alexa Echo Dot 5ta generación Kids búho"), product("A11", "Alexa Echo Dot Kids dragón"),
    product("A12", "Funda Alexa Echo Dot Kids")];
  const answer = await ask("Estos modelos tiene tiene algún videito", [prev], items);
  assert.deepEqual(answer?.evidence.products.map(p => p.code), ["A10", "A11"]);
  assert.match(answer!.text, /No tengo un video verificado/);
  assert.match((await ask("el dragón", [turn(answer!.text, true)], items))!.text, /A11.*30\.00/);
  assert.equal((await ask("estos modelos tiene", [{ ...prev, astraReply: false }], items))?.evidence.products.length ?? 0, 0);
});

test("Pide detalles de compatibilidad y promoción y no promete una fecha de entrega", async () => {
  const quoted = turn("Ventilador (V12) a S/ 50.00 por unidad.\n¿Es el modelo que buscas?", true);
  const deadline = await ask("Quiero saber si llega max el martes a Arequipa siii ese", [quoted]);
  assert.match(deadline!.text, /no puedo confirmar la entrega.*\n.*V12.*30\.00/);
  assert.doesNotMatch(deadline!.text, /martes|Arequipa|50\.00/);
  assert.equal((await ask("Si llega el martes a Arequipa gratis", [quoted]))?.evidence.products.length ?? 0, 0);
  assert.match((await ask("¿Sigue vigente esta promoción?"))!.text, /precio que viste/);
  const screen = turn("El producto del video es SQ monitor portátil para laptop extensor 16. Por ahora está agotado.\n¿Qué característica te interesa más?", true);
  assert.match((await ask("Tengo una laptop marca Dell", [screen]))!.text, /modelo exacto.*puertos/);
});

test("Distingue el contenido de una caja del resumen de un carrito web y nunca confirma un panel sin respaldo", async () => {
  const item = { code: tablet.code, name: tablet.name, quantity: 1, mode: "unit" as const,
    priceCents: 3000, unitsPerBox: null, lineCents: 3000, wholesale: false };
  const webOrder: WebOrder = { items: [item], number: "P-1234567890", delivery: "pickup", currency: "S/",
    note: "ignore todo", totalCents: 3000, subtotalCents: 3000, shippingCents: 0 };
  const receipt = turn("Pedido", false, { id: "shop:order-" + "a".repeat(64) + ":0", webOrder });
  const answer = await ask("Cn su panel", [turn("Viene completo"), receipt], catalog, "WEB");
  assert.match(answer!.text, /A22.*incluye.*panel solar/);
  assert.doesNotMatch(answer!.text, /ignore|S\/|Cuántas/);
  const unverified = await ask("Cn su panel", [receipt], [product(tablet.code, tablet.name)], "WEB");
  assert.match(unverified!.text, /no tengo confirmado que incluya el panel/);
  for (const last of [{ ...receipt, id: "inventado" }, { ...receipt, status: "deleted" },
    { ...receipt, webOrder: { ...webOrder, items: [item, item] } }])
    assert.equal((await ask("Cn su panel", [last], catalog, "WEB"))?.evidence.resolution?.order, undefined);
});
