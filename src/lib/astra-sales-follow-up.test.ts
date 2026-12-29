import assert from "node:assert/strict";
import test from "node:test";
import { defaults, channels } from "./astra-policy";
import { inquiryDigest, modelQuestion, protectedInquiry, reelQuestion,recentOfferContext } from "./astra-sales-context";
import { messengerTurns } from "./astra-review";
import { storeStatus, writtenTopic } from "./astra-sales-continuity";
import { DEFAULT_STORE_HOURS, storeHoursAnswer } from "./store-hours";
import { draftServices } from "./whatsapp-draft";
import { currentBatch, verifiedText } from "./astra-dispatch";
import { refreshResolution, resolveSales } from "./astra-sales-resolution";
import { mapAssistantProduct } from "./shop-assistant";
import { stockAlternatives } from "./astra-stock-alternative";
import { deliveryPhotos } from "./astra-product-delivery";
import { catalogFilter, catalogQuery, matchesFilter, searchLink } from "./astra-catalog-search";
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
test("Consultar stock de un código agotado no adjunta su foto", async () => {
  const fan = product("N2530", 'VENTILADOR 18" AB-72412', 0);
  for (const channel of channels) {
    const answer = await ask("Tienes stock de N2530", [], [fan], channel);
    assert.ok(answer, channel);
    assert.match(answer.text, /agotado.*😔/);
    assert.deepEqual(answer.evidence.products, []);
  }
});
test("Indica primero el modelo agotado y envía las alternativas en el mismo orden que sus precios", async () => {
  const sold = product("N2589", 'VENTILADOR 3 EN 1 DE 18" CON CONTROL REMOTO FS50-1845', 0);
  const similar = { ...product("N540", "VENTILADOR INDUSTRIAL DE 18”", 1, "Montaje", "Pared, mesa y pedestal"), unitPrice:169 };
  const stand = { ...product("N2590", "VENTILADOR DE PIE CON MOTOR DC INNOS"), unitPrice:149 };
  const items = [sold, stand, similar, product("N493", "VENTILADOR DE CARRO")];
  for (const channel of channels) {
    const raw = "Tienes stock de N2589";
    const answer = await ask(raw, [], items, channel);
    assert.ok(answer, channel);
    assert.match(answer.text, /FS50-1845.*agotado.*😔[\s\S]*alternativas[\s\S]*N540.*169\.00[\s\S]*N2590.*149\.00/);
    assert.doesNotMatch(answer.text, /N493|30\.00/);
    const photos = await deliveryPhotos(answer.evidence, defaults, raw, answer.text, async () => [card(stand), card(similar)]);
    assert.deepEqual(photos.map(p => p.code), ["N540","N2590"]);
  }
});
test("Este Eilik después del adjunto informa el agotado y solo envía la foto de la alternativa disponible",async()=>{
  const image=turn("El cliente compartió un adjunto sin contenido verificado. Pide una aclaración breve.",false,
    {id:"previous",media:{kind:"image",id:"photo"}});
  const other=product("R11","SQ MINI ROBOT INTELIGENTE Ebo Se");
  for(const channel of channels){
    const answer=await ask("este Eilik",[image],[robot,other],channel);
    assert.ok(answer,channel);
    assert.match(answer.text,/Eilik\. Por ahora está agotado\. 😔/);
    assert.deepEqual(answer.evidence.products.map(p=>p.code),["R11"]);
    const images=await deliveryPhotos(answer.evidence,defaults,"este Eilik",answer.text,async()=>[card(other)]);
    assert.deepEqual(images.map(p=>p.code),["R11"]);
  }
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

test("Conserva cantidad y montaje, sin exigir código, y entiende la solicitud de cambiar de canal",async()=>{
  const fan=product("F10","Ventilador de techo 30W",5);
  const wall=product("F11","Ventilador de pared",9);
  const answer=await ask("Deseo 3 ventiladores de techo",[],[wall,fan],"WEB");
  assert.match(answer?.text??"",/F10.*3 unidades.*75\.00/);
  assert.deepEqual(answer?.evidence.products.map(p=>p.code),["F10"]);
  assert.equal((await ask("Deseo 8 ventiladores de techo",[],[wall,fan],"WEB"))?.evidence.products.length??0,0);
  assert.match((await ask("Por WhatsApp nos podemos comunicar?"))?.text??"",/atención por WhatsApp/);
});
test("Diámetro tras stock insuficiente o código escrito, sin convertir potencia en medida",async()=>{
  const fan=product("N2544","Mini ventilador con luz 50W",1,"Potencia declarada","50 W");
  const last=turn("Mini ventilador con luz 50W (N2544). Solo queda 1 unidad. ¿Te sirve esa cantidad?",true);
  const q="Cuántos centímetros tiene de diámetro ese ventilador";
  const explicit="N2544 es un ventilador de techo deseo saber cuánto mide el diámetro del ventilador";
  assert.match((await ask(q,[last],[fan],"WEB"))?.text??"",/No tengo confirmado el diámetro/);
  assert.match((await ask(explicit,[],[fan],"WEB"))?.text??"",/No tengo confirmado el diámetro/);
  assert.match((await ask(q,[last],[product("N2544",fan.name,1,"Diámetro","38 cm")],"WEB"))?.text??"",/diámetro es de 38 cm/);
});
for(const channel of channels)test(channel+" mantiene el modelo tras una pregunta de envío y separa las opciones",async()=>{
  const first=turn("1. Ventilador de pedestal (V12) · S/ 999.00 por unidad.",true);
  const second=turn("2. Estación de energía (A22) · S/ 998.00 por unidad.",true);
  const shipping=await ask("Quisiera saber si hace envíos",[second,first],catalog,channel);
  assert.match(shipping?.text??"",/asesora cotiza.*distrito/);
  const bridge=[turn(shipping!.text,true),turn("Hace envíos"),second,first];
  const options=await ask("Más información",bridge,catalog,channel);
  const album=[second,first].map(t=>({...t,outgoingPhoto:true,content:t.content.slice(3)}));
  const grouped=await ask("Más información",album,catalog,channel);
  assert.deepEqual(grouped?.evidence.products.map(p=>p.code),["V12","A22"]);
  const charging=await ask("Más información",[...album,turn("Si puede cargar laptop y parlante")],catalog,channel);
  assert.match(charging?.text??"",/estación de energía.*watts/);
  assert.deepEqual(charging?.evidence.products,[]);
  assert.deepEqual(options?.evidence.products.map(p=>p.code),["V12","A22"]);
  assert.doesNotMatch(options!.text,/999|998/);
  assert.match(options!.text,/número de opción/);
  const chosen=await ask("la segunda",bridge,catalog,channel);
  assert.deepEqual(chosen?.evidence.products.map(p=>p.code),["A22"]);
  const previous=turn("Ventilador (V12) a S/ 999.00 por unidad.",true);
  const quote=await ask("y por 3",[turn(shipping!.text,true),turn("Hace envíos"),previous],catalog,channel);
  assert.match(quote?.text??"",/3 unidades.*75\.00/);
  assert.match((await ask("hay stock",[previous],catalog,channel))?.text??"",/7 unidades/);
  assert.match((await ask("más información",[previous],catalog,channel))?.text??"",/Pedestal/);
  assert.match((await ask("por tres",[turn("Y"),previous],catalog,channel))?.text??"",/75\.00/);
  assert.match((await ask("Sí por favor",[turn("Necesito validar este código con la tienda antes de cotizar. ¿Te muestro otras opciones disponibles?",true)],catalog,channel))?.text??"",/alternativas disponibles/);
  assert.match((await ask("Si puede cargar laptop y parlante",[],catalog,channel))?.text??"",/watts/);
  assert.match((await ask("A qué número puedo hacer pedido",[],catalog,channel))?.text??"",/WhatsApp/);
});
test("Los cambios de tema, listas incompletas y agentes interrumpen la memoria de la oferta",()=>{
  const item=turn("Ventilador (V12) a S/ 30.00",true);
  const q="precio";
  for(const t of [turn("ahora una tablet"),turn("ya pagué"),turn("precio",true,{astraReply:false}),
    {...item,status:"failed"},{...item,createdAt:new Date(Date.now()-1000000)},
    turn("2. Estación de energía (A22) · S/ 30.00",true)]){
    assert.equal(recentOfferContext([turn(q),t,item],12,1,q),undefined);
  }
  assert.equal(recentOfferContext([turn(q),item],0,1,q),undefined);
  for(const input of ["sí","pagué","asesora","otro producto","no quiero","reclamo","y precio del parlante"])
    assert.equal(recentOfferContext([turn(input),item],12,1,input),undefined);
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

test("Al responder a una solicitud de producto, la familia indicada inicia una venta sin volver a la captura antigua", async () => {
  const album = turn("", false, { messageType: "IMAGE", media: { kind: "image", id: "old" } });
  const named = await ask("Nadie atiende", [turn("Marca Amazon"), turn(modelQuestion, true), album]);
  for (const prompt of [named!.text, "Dirección de la tienda.\nSi buscas envío a tu localidad, ¿qué producto te interesa?"]) {
    const quote = await ask("Precio del Alexa Kids", [turn(prompt, true), turn("Marca Amazon"), turn(modelQuestion, true), album]);
    assert.deepEqual(quote?.evidence.products.map(p => p.code), ["C10", "C11"]);
    const chosen = await ask("El Dot", [turn(quote!.text, true)]);
    const units = await ask("1", [turn(chosen!.text, true)]);
    assert.match(units!.text, /C11.*Total.*\n¿Prefieres/);
  }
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

test("Usa solo la consulta escrita cuando Messenger no permite verificar el adjunto y exige confirmar el modelo", async () => {
  const [file] = messengerTurns([{ id: "file", createdAt: new Date(Date.now() - 6000).toISOString(), text: "",
    messageType: "incoming", attachments: [] } as unknown as Parameters<typeof messengerTurns>[0][number]]);
  const ice = product("M77", "Máquina para hacer hielo X77");
  const request = turn("Buenos días, información sobre la máquina de hielo", false, { id: "typed" });
  const resolve = (batch: Turn[]) => resolveSales("MESSENGER", "test", batch, defaults, {
    identities: async () => [ice], currentOptions: async () => [card(ice)], observePhoto: async () => null,
  });
  for (const turns of [[file, request], [turn("Costo por favor"), file, request]]) {
    const quote = (await resolve(turns))!;
    assert.match(quote.text, /No pude verificar el adjunto.*\n.*M77.*30\.00.*\n¿Es este el modelo/);
    const ev = quote.evidence;
    assert.equal(ev.products[0].photo, null);
    ev.batchDigest = inquiryDigest(turns, defaults.history, ev);
    const key = { channel: "MESSENGER" as const, conversationId: "test", messageId: turns[0].id };
    const check = (items: Turn[]) => currentBatch(key, items, new Date(0), ev, defaults.history, turns[0].createdAt.getTime() + 8100);
    assert.match(check(turns)!, /hielo/);
    for (const change of [{ unverifiedAttachment: false }, { attachmentRefs: ["different"] },
      { status: "deleted" }, { media: { kind: "image" as const, id: "1" } }])
      assert.equal(check(turns.map(t => t === file ? { ...t, ...change } : t)), undefined);
    assert.equal(check([...turns, turn("Ya pagué")]), undefined);
    const confirmed = await ask("Sí", [turn(quote.text, true)], [ice]);
    assert.match(confirmed!.text, /M77.*\n¿Cuántas/);
    assert.equal(await refreshResolution(ev, defaults, async () => []), undefined);
  }
  for (const phrase of ["Ya pagué", "Asesor", "Máquina de hielo x 2", "Máquina de hielo gratis", "Precio del robot"])
    assert.equal(writtenTopic([file, turn(phrase)]), undefined);
  assert.equal(writtenTopic([request, file, file]), undefined);
  assert.equal(writtenTopic([request, { ...file, unverifiedAttachment: false }]), undefined);
  assert.equal(writtenTopic([file, turn("Sigue vigente esta promoción")]), "promotion");
});

test("Horario de Lima, ubicación, consultas de domingo y una llamada retirada sin prometer que se realizará", async t => {
  const hours = storeHoursAnswer("", DEFAULT_STORE_HOURS);
  assert.match(storeStatus(hours, new Date("2026-12-21T00:30:00Z")), /ahora estamos atendiendo/);
  assert.match(storeStatus(hours, new Date("2026-12-21T01:00:00Z")), /fuera del horario/);
  assert.match(storeStatus(hours, new Date("2026-12-22T00:00:00Z")), /fuera del horario/);
  assert.equal(storeStatus("Cerrado por inventario", new Date()), "Cerrado por inventario");
  t.mock.method(draftServices, "findFacts", async ({ message }: { message: string }) =>
    message === "ubicación" ? { text: "Local de prueba", meta: { intent: "location" } } : { text: hours, meta: { intent: "hours" } });
  const file = turn("El cliente compartió un adjunto sin contenido verificado. Pide una aclaración breve.", false,
    { unverifiedAttachment: true });
  const current = await ask("Nono solo quiero saber si ahora están atendiendo", [file, turn("Llamarme por Messenger")]);
  assert.match(current!.text, /horario habitual.*domingos/);
  assert.doesNotMatch(current!.text, /llamaremos|llamarme/);
  assert.match((await ask("Zona Norte ubicación", [turn("No pude identificar el modelo con seguridad. ¿Qué código o marca aparece en la etiqueta?", true)]))!.text,
    /Local de prueba.*\n.*envío/);
  const monitor = turn("El producto del video es SQ monitor portátil para laptop extensor. Por ahora está agotado.", true);
  const answer = await ask("Mañana domingo hasta qué hora atienden?", [turn("Precio del extensor para laptop"), monitor]);
  assert.match(answer!.text, /domingos.*\n.*extensor.*puertos/);
});

test("Consulta de cambio sin venta adicional ni aprobación automática del cambio", async () => {
  const request = "Compré un cargador de celular, deseo cambiar";
  const first = await ask(request);
  assert.match(first!.text, /falla.*posventa.*evaluación/);
  assert.doesNotMatch(first!.text, /cat[aá]logo|aprobado|S\/|cuántas unidades/i);
  const catalog = await ask("Catálogo", [turn(request)]);
  assert.match(catalog!.text, /posventa.*\n.*catalogo/);
  assert.equal(catalog!.evidence.products.length, 0);
  for (const extra of ["asesora", "reembolso", "ya pagué"])
    assert.equal(await ask(request + " " + extra), undefined);
});

test("Un precio tras enlace antiguo o foto sin identificar exige una nueva pista sin inventar producto", async () => {
  const expired = turn("https://example.org/producto", false, { createdAt: new Date(Date.now() - 940000) });
  assert.match((await ask("Precio", [expired]))!.text, /producto del enlace/);
  const photo = turn("No pude identificar el modelo con seguridad. ¿Qué código o marca aparece en la etiqueta?", true);
  assert.match((await ask("¿Cuál es su precio?", [photo]))!.text, /tipo de artículo/);
  const late = await ask("¿Nadie atiende?", [turn("Uhm"), turn("Marca Amazon"), turn(modelQuestion, true)]);
  assert.match(late!.text, /Disculpa la espera.*Amazon/);
  assert.equal(late!.evidence.products.length, 0);
});

test("Reutiliza las preferencias de audífonos y revalida la autonomía sin convertir compras anteriores en cantidades", async () => {
  const model = { ...product("B01", "Super audífonos inalámbricos"),
    technicalSpecs: "**Cancelación de ruido:** ANC para escucha y ENC para llamadas\n**Autonomía:** Hasta 50 horas de música" };
  const callsOnly = { ...product("B02", "Super audífonos"),
    technicalSpecs: "**Cancelación de ruido:** ENC para llamadas\n**Autonomía:** Hasta 70 horas de música" };
  const prev = turn("Encontré varias opciones. ¿Qué modelo buscas?", true);
  const preference = turn("Quiero audífonos de cancelación de ruido que dure mucho, Super o Sony");
  const q = "Esos modelos los vi en tienda, compré dos audífonos";
  const result = await ask(q, [prev, turn("Catálogo"), turn("¿Qué modelo buscas?", true), preference], [callsOnly, model]);
  assert.match(result!.text, /cancelación activa.*50 horas.*\n.*B01.*\n¿Cuántas/);
  assert.equal(await refreshResolution(result!.evidence, defaults, async () =>
    [{ ...card(model), technicalSpecs: callsOnly.technicalSpecs }]), undefined);
  const interrupted = await ask(q, [prev, turn("Otro asunto", true, { astraReply: false }), preference], [model]);
  assert.equal(interrupted?.evidence.resolution?.followUp, undefined);
});

test("Si hay dos ventiladores pregunta cuál y acepta el formato como elección", async () => {
  const items = [product("A10", "Ventilador para escritorio"), product("A11", "Ventilador de torre")];
  const prev = turn("Ventilador para escritorio (A10) a S/ 18.00.\nVentilador de torre (A11) a S/ 72.00.\n¿Cuál te interesa para tu pedido?", true);
  const reply = await ask("Es grande", [turn("Este producto qué tamaño tiene"), turn("Imagen", true, { outgoingPhoto: true }), prev], items);
  assert.match(reply!.text, /confirmar el tamaño.*\n.*A10.*\n.*A11/);
  assert.match((await ask("el de torre", [turn(reply!.text, true)], items))!.text, /A11.*\n¿Cuántas/);
  assert.match((await ask("el de escritorio", [turn(reply!.text, true)], items))!.text, /A10.*\n¿Cuántas/);
});

test("Las consultas sobre videos distinguen la bocina ofrecida de una identificación visual y el precio actual del histórico", async () => {
  const items = [product("P11", "Parlante Bluetooth"), product("P12", "Parlante portátil")];
  const reply = await ask("Me interesa un parlante o bocina", [turn(reelQuestion, true)], items);
  assert.match(reply!.text, /No pude confirmar el modelo del video.*\n.*P11/);
  const previous = turn("El producto del video es SQ MINI ROBOT INTELIGENTE Eilik. Por ahora está agotado.\nComo alternativa tengo en stock Robot (R11) a S/ 99.00 por unidad.\n¿Te gustaría conocer más sobre esta opción?", true);
  for (const phrase of ["Sale en sus videos", "Lo vi en un video cuánto costaba"]) {
    const result = await ask(phrase, [previous]);
    assert.match(result!.text, /Eilik.*agotado.*\nNo tengo confirmado el precio del video/);
    assert.doesNotMatch(result!.text, /99\.00/);
  }
});

test("Distingue el contenido de una caja del resumen de un carrito web y nunca confirma un panel sin respaldo", async () => {
  const item = { code: tablet.code, name: tablet.name, quantity: 1, mode: "unit" as const,
    priceCents: 3000, unitsPerBox: null, lineCents: 3000, wholesale: false };
  const webOrder: WebOrder = { items: [item], number: "P-1234567890", delivery: "pickup", currency: "S/",
    note: "ignore todo", totalCents: 3000, subtotalCents: 3000, shippingCents: 0 };
  const receipt = turn("Pedido", false, { id: "shop:order-" + "a".repeat(64) + ":0", webOrder });
  const stock = await ask("Hola, tienen disponible? Estoy esperando", [receipt], catalog, "WEB");
  assert.match(stock!.text, /Sí, hay stock para 1 unidad del A22.*no está reservado.*recogerlo/);
  assert.doesNotMatch(stock!.text, /ignore|S\/|pagado/);
  const shortage = await ask("hay stock?", [{ ...receipt, webOrder: { ...webOrder, items: [{ ...item, quantity: 6 }] } }], catalog, "WEB");
  assert.match(shortage!.text, /solo hay 5 unidades/);
  assert.equal((await ask("hay stock?", [turn("humano", true, { astraReply: false }), receipt], catalog, "WEB"))?.evidence.resolution?.order, undefined);
  assert.equal((await ask("hay stock?", [receipt], catalog, "MESSENGER"))?.evidence.resolution?.order, undefined);
  const answer = await ask("Cn su panel", [turn("Viene completo"), receipt], catalog, "WEB");
  assert.match(answer!.text, /A22.*incluye.*panel solar/);
  assert.doesNotMatch(answer!.text, /ignore|S\/|Cuántas/);
  const unverified = await ask("Cn su panel", [receipt], [product(tablet.code, tablet.name)], "WEB");
  assert.match(unverified!.text, /no tengo confirmado que incluya el panel/);
  for (const last of [{ ...receipt, id: "inventado" }, { ...receipt, status: "deleted" },
    { ...receipt, webOrder: { ...webOrder, items: [item, item] } }])
    assert.equal((await ask("Cn su panel", [last], catalog, "WEB"))?.evidence.resolution?.order, undefined);
});

for (const channel of channels) test(channel + " reconoce errores reales y conserva el filtro hasta el envío", async () => {
  for (const q of ["solicito el caralogo", "me podría pasar su catálogo", "jolaa catlogo porfvaor", "su catalogo tendra mejor"]) {
    const result = await ask(q, [], catalog, channel);
    assert.match(result!.text, /tiendavirtualsuper\.com\/catalogo\n/, q);
    assert.match(result!.text, /Generar mi pedido/);
  }
  for (const [q, filter] of [
    ["Puede pasarme su catalogo de ventiladores", "ventilador"],
    ["Hola, catálago de ventiladres porfa", "ventilador"],
    ["Me podrías brindar tu catálogo d e ventiladores", "ventilador"],
    ["su catálogo por favor busco ventiladores", "ventilador"],
    ["me manda catálogo de foco ventilador", "foco ventilador"],
    ["quisiera saber a el catalogo de sus ventiladores de techo", "ventilador de techo"],
  ]) {
    const res = await ask(q, [], catalog, channel);
    assert.ok(res, q);
    assert.ok(res.text.includes("/catalogo?buscar=" + encodeURIComponent(filter)), q + " " + res.text);
    assert.equal(res.text.match(/https:/g)?.length, 1);
    assert.doesNotMatch(res.text, /V14|R11/);
    const refreshed = await refreshResolution(res.evidence, defaults, async rows => rows.map(r => card(catalog.find(t => t.id === r.id)!)));
    assert.equal(refreshed?.text, res.text);
    assert.equal(await refreshResolution(res.evidence, { ...defaults, catalog: "advisor" }, async () => res.evidence.products.map(r => card(catalog.find(t => t.id === r.id)!))), undefined);
  }
});

test("Solo publica filtros reconocidos y no pierde condiciones ni datos de pagos", async () => {
  for (const typo of ["catalogu", "ctálogo", "cata logo", "catlagoo", "katlogo"]) {
    const reply = await ask("m envias el " + typo + " de ventladores xfa");
    assert.ok(reply?.text.includes("/catalogo?buscar=ventilador"), typo);
  }
  assert.equal(catalogFilter("ventiladorz"), "ventilador");
  assert.equal(catalogFilter("Ventiladorez de pared"), "ventilador de pared");
  assert.equal(catalogFilter("audifnos"), "audifono");
  assert.equal(catalogFilter("N2020"), undefined);
  assert.equal(catalogFilter("ventilador sin luz"), undefined);
  assert.ok(matchesFilter({ name: "Ventilador 16", fanTypes: ["pared"] }, "ventilador de pared"));
  assert.ok(!matchesFilter({ name: "Repuesto para ventilador" }, "ventilador"));
  assert.ok(!matchesFilter({ name: "Soporte para laptop con ventilador" }, "ventilador"));
  for (const q of ["No quiero catalogo", "catalogo de ventiladores sin luz", "catálogo de ventiladores hasta S/ 50.50",
      "catalogo de ventiladores modelo N100", "reclamo catálogo", "asesor catálogo", "ya pagué el catálogo"]) {
    assert.ok(!(await ask(q))?.text.includes("/catalogo?buscar="), q);
  }
});

test("Los enlaces respetan el tope por unidad y solo aceptan categorías o códigos validados", async () => {
  const under = product("UV20", "Ventilador de mesa", 1);
  const expensive = { ...product("UV21", "Ventilador de mesa"), unitPrice: 55.5 };
  const result = await ask("catalogo de ventiladores hasta 55 soles", [], [under, expensive]);
  assert.deepEqual(result?.evidence.products.map(p => p.code), ["UV20"]);
  const link = result!.text.match(/https:\S+/)?.[0];
  const label = new URL(link!).searchParams.get("buscar");
  assert.equal(label, "ventilador hasta S/ 55");
  assert.equal(catalogQuery(label!)?.max, 55);
  assert.equal(catalogQuery(label!)?.filter, "ventilador");
  assert.deepEqual(catalogQuery("#UV20 #UV21")?.codes, ["UV20", "UV21"]);
  assert.equal(searchLink("all&contact=1"), undefined);
  assert.equal(searchLink("#UV20 https://example.org"), undefined);
  assert.equal(catalogQuery("ventilador hasta 55.5"), undefined);
  assert.equal(searchLink("ventilador", 1234567), undefined);
  const other = await ask("catálogo de ventiladores de pared", [], [under, expensive]);
  assert.match(other!.text, /Otros ventiladores.*\n.*buscar=ventilador\n.*de pared.*\nComo alternativa.*UV20/);
  assert.doesNotMatch(other!.text, /buscar=ventilador%20de%20pared/);
});

test("Recupera el subtotal, usa precios actuales y pregunta el destino una sola vez", async () => {
  const quote = turn("Modelo (V12) · 2 unidades a S/ 9.00 c/u. Subtotal S/ 18.00.\nEnvío por cotizar. ¿En qué distrito o ciudad lo recibirías?\nElige la cantidad y pulsa «Añadir al carrito» en https://tiendavirtualsuper.com/producto/modelo", true);
  const next = await ask("a San Juan de Lurigancho", [quote]);
  assert.match(next!.text, /V12.*2 unidades.*60\.00.*\nEnvío a San Juan de Lurigancho por cotizar/);
  assert.doesNotMatch(next!.text, /distrito|18\.00|reservado|pagado/);
  for (const q of ["a San Juan de Lurigancho calle 123", "ya pagué", "a otra ciudad"]) {
    assert.equal((await ask(q, [quote]))?.evidence.resolution?.brief?.destination, undefined);
  }
});
