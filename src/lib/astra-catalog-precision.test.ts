import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nearestProducts, productNeed, syncVectors } from "./astra-semantic";
import { semanticOffer } from "./astra-catalog-retrieval";
import assert from "node:assert/strict";
import test from "node:test";
import { channels, defaults, type AstraChannel } from "./astra-policy";
import { matchesVariant } from "./astra-gallery-filter";
import { productGallery } from "./astra-gallery";
import { requests } from "./astra-requests";
import { guidanceSources } from "./astra-guidance";
import { prepareDraft } from "./astra-decision";
import { reviewFacts } from "./super-bot";
import { refreshResolution, resolveSales } from "./astra-sales-resolution";
import { verifiedText } from "./astra-dispatch";
import { prisma } from "./prisma";
import { briefInquiry, briefOptions, briefText, offerReply } from "./astra-brief-offer";
import { questionFocus, detailById } from "./astra-question";
import { serviceInquiry } from "./astra-inquiry-routing";
import { mapAssistantProduct } from "./shop-assistant";
import type { Turn } from "./whatsapp-draft";

function row(code: string, name: string, stockUnits = 7) {
  return {
    id: code, code, name, slug: code, category: name.includes("robot") ? "Robots de compañía" : "Hogar",
    unitPrice: 90, wholesalePrice: 75, wholesaleMinQty: 3, unitsPerBox: null, boxPrice: null,
    brand: null, description: null, technicalSpecs: null, externalCode: null,
    stockUnits, isVisible: stockUnits > 0, localImageUrl: null,
  };
}
const rows = [
  row("R10", "Mini robot inteligente Looi"),
  { ...row("R11", "Mini robot inteligente Loona"), stockUnits: 1 },
  row("R12", "Mini robot inteligente Eilik", 0),
  row("R13", "Mini robot inteligente EMO2"),
  row("R14", "Mini robot inteligente Ebo Se"),
  row("R15", "Mini robot inteligente YAM-10-22"),
  row("B10", "Linterna BS-L3976"),
  row("P10", "SQ Tela para projector 120 pulgadas HYPRO1726"),
  row("P11", "Proyector 150 pulgadas"),
  row("P12", "Tela para proyector 150 pulgadas", 0),
  row("V10", 'Ventilador Chen 16" con botones'),
  row("V11", "Ventilador industrial de 18”"),
  row("V12", "Ventilador USB 18W"),
  row("V13", "Soporte para laptop con ventilador 18 pulgadas"),
  row("V14", "Ventilador de 16.5 pulgadas"),
  row("P00333-422", "Bicimoto azul"),
  { ...row("RGLO-0130", "Artículo de regalo"), unitPrice: 0.07 },
];
test("Astra recupera por uso, confirma la ficha y cotiza con el precio actual", async t => {
  const directory = await mkdtemp(join(tmpdir(), "astra-test-"));
  t.after(()=>rm(directory, {recursive:true, force:true}));
  const file = join(directory,"vectors.json");
  const items = [row("P11","Proyector portátil"), row("C11","Cable HDMI"), row("P12","Proyector",0)];
  const query = "Quiero ver películas en la pared";
  let calls = 0, confidence = .95;
  const http: typeof fetch = async (url, opts) => {
    const body = JSON.parse(String(opts?.body));
    if (String(url).endsWith("/embeddings")) {
      calls++;
      return Response.json({data:body.input.map((text:string,index:number)=>({
        index,embedding:[text.includes("Cable")?0:1,1,...Array(510).fill(0)]
      })).reverse()});
    }
    return Response.json({status:"completed", output_text:JSON.stringify({confidence,kind:"options",picks:[0]})});
  };
  assert.equal(await syncVectors(items,file,http),2);
  items[0].unitPrice=147;
  await syncVectors(items,file,http);
  assert.equal(calls,1);
  for (const text of ["1","quiero 1 unidad","quiero el P11","necesito pagar mi pedido","busco algo para mi correo","quiero algo para a@b.pe"])
    assert.equal(productNeed(text),false,text);
  assert.ok(productNeed("mi internet no llega al segundo piso"));
  for (const channel of ["WEB","WHATSAPP"] as const) {
    const result = await resolveSales(channel,"test",[{id:"x",content:query,messageType:"TEXT",senderType:"CUSTOMER",
      direction:"INBOUND",createdAt:new Date(),status:"sent"}],defaults,{
      identities:async()=>items, observePhoto:async()=>assert.fail(),
      currentOptions:async records=>records.map(r=>mapAssistantProduct(items.find(i=>i.id===r.id)!,"S/")),
      semantic:(msg,rows,n)=>semanticOffer(msg,rows,n,file,http)
    });
    assert.match(result?.text??"",/147/);
    assert.deepEqual(result?.evidence.products.map(r=>r.code),["P11"]);
  }
  confidence=.7;
  assert.deepEqual(await semanticOffer(query,items,3,file,http),[]);
  assert.deepEqual(await nearestProducts(query,items,file,async()=>new Response(null,{status:429})),[]);
  items[0].name="Otro artículo";
  items[1].isVisible=false;
  assert.deepEqual(await nearestProducts(query,items,file,http),[]);
});

function answer(channel: AstraChannel, ...messages: string[]) {
  const turns = messages.reverse().map((content, i): Turn => ({
    id: String(i), content, messageType: "TEXT", senderType: "CUSTOMER", direction: "INBOUND",
    createdAt: new Date(Date.now() - 8000 - i * 1000), status: "sent",
  }));
  return resolveSales(channel, "test", turns, defaults, {
    identities: async () => rows,
    currentOptions: async records => records.map(r => mapAssistantProduct(rows.find(p => p.id === r.id)!, "S/")),
    observePhoto: async () => assert.fail("Consulta de texto"),
  });
}

function fanModel(code: string, watts: number, brand = "Opalux", stock = 6, mount = "Techo") {
  return { ...row(code, "Foco ventilador con control " + watts + "W", stock),
    technicalSpecs: [
      "- **Marca:** " + brand, "- **Montaje:** " + mount, "- **Potencia declarada:** " + watts + " W",
      "- **Control:** Control remoto", "- **Iluminación:** LED de tres tonos",
    ].join("\n") };
}

const small = { ...fanModel("FV11", 30), unitPrice: 59, wholesalePrice: 45 };
const large = { ...fanModel("FV12", 48), unitPrice: 120, wholesalePrice: 100 };
const wrong = [
  fanModel("FV13", 30, "Opalux", 4, "Pared"),
  { ...fanModel("FV14", 30), name: "Soporte para ventilador de techo 30W" },
  { ...fanModel("FV15", 30), name: "Ventilador de laptop 30W" },
  { ...fanModel("FV16", 30), unitPrice: 1 },
  { ...fanModel("FV17", 30), isVisible: false },
  { ...fanModel("FV18", 30), name: "Foco tipo ventilador de techo 30W" },
  { ...fanModel("FV19", 30), name: "Ventilador Opalux 130W" },
  { ...row("FV20", "Ventilador Opalux 30W"), description: "También se busca como ventilador de techo" },
];

type SearchItem = Omit<ReturnType<typeof row>, "technicalSpecs" | "description" | "localImageUrl"> & {
  technicalSpecs: string | null; description: string | null; localImageUrl: string | null;
};
function searchSale(channel: AstraChannel, catalog: SearchItem[], text: string, previous?: string) {
  const turns = [text, ...(previous ? [previous] : [])].map((content, i): Turn => ({
    id: String(i), content, messageType: "TEXT", senderType: i ? "AGENT" : "CUSTOMER",
    astraReply: !!i, direction: i ? "OUTBOUND" : "INBOUND", status: "sent",
    createdAt: new Date(Date.now() - i * 1000),
  }));
  return resolveSales(channel, "test", turns, defaults, {
    identities: async () => catalog,
    currentOptions: async items => items.map(item => mapAssistantProduct(catalog.find(r => r.id === item.id)!, "S/")),
    observePhoto: async () => assert.fail("Solo texto"),
  });
}

test("Astra entrega la búsqueda corregida y confirma el stock al enviarla", async t => {
  const speaker = row("P1054", "Parlante BT grande");
  const products = prisma.product;
  const originalFindMany = products.findMany;
  let inStock = true;
  products.findMany = (async () => inStock ? [speaker] : []) as unknown as typeof originalFindMany;
  t.after(() => { products.findMany = originalFindMany; });

  const raw = "parlantes geandes";
  const url = "https://tiendavirtualsuper.com/?q=parlantes+grandes&inStock=1";
  for (const channel of channels) {
    const response = await searchSale(channel, [speaker], raw);
    assert.ok(response?.evidence.resolution);
    assert.equal(response.evidence.resolution.type, "catalogSearch");
    assert.ok(response.text.endsWith(url));
    assert.equal(await verifiedText(response.evidence, defaults, raw), response.text);
    assert.equal(await verifiedText(response.evidence, defaults, "parlantes pequeños"), undefined);
    inStock = false;
    assert.equal(await verifiedText(response.evidence, defaults, raw), undefined);
    inStock = true;
  }
});

const target = "ventilador de techo Opalux 30w";
test("Corrige el tipo de producto sin alterar marca, montaje, potencia ni SKU", async () => {
  for (const query of ["ventiladr de techo Opalux 30w", "bentilador de techo opalux 30w"]) {
    const result = await searchSale("MESSENGER", [large, ...wrong, small], query);
    assert.deepEqual(result?.evidence.products.map(item => item.code), ["FV11"]);
  }
  const selection = await searchSale("WEB", [small, large, ...wrong], "Katalogo de ventiladres de techo");
  assert.match(selection!.text, /catalogo\?buscar=ventilador%20de%20techo/);
  assert.deepEqual(selection!.evidence.products.map(item => item.code), ["FV11", "FV12"]);
  const exact = await searchSale("MESSENGER", [small, large, ...wrong], "Caralogo de bentilador de techo opalux 30w");
  assert.deepEqual(exact?.evidence.products.map(item => item.code), ["FV11"]);
  assert.match(exact!.text, /catalogo\?buscar=%23FV11\n/);
  const digital = await searchSale("WEB", [small, large], "Me puedes enviar el catálogo en PDF de ventiladores");
  assert.match(digital!.text, /Catálogo digital.*\n.*catalogo\?buscar=ventilador/);
  assert.doesNotMatch(digital!.text, /archivo adjunto|\.pdf/i);
});
const commerce = [
  row("S10", "Mini parlante Bluetooth"),
  row("S11", "Parlante con luces"),
  row("S12", "Cable para parlante"),
  row("S13", "Parlante Bluetooth económico", 0),
  { ...row("T11", "Tablet Android 10"), unitPrice: 150 },
  row("T12", "Tablet Android 8"),
  row("W12", "Smart Watch T900"),
  row("G13", "Consola con 1000 juegos"),
  row("V21", "Ventilador sombrero con panel solar"),
  { ...row("M22", "Masajeador para pies"), slug: "masajeador-m22", localImageUrl: "/uploads/products/M22.png" },
  row("P23", "Proyector HY300 Pro"),
  row("P24", "Pack gamer proyector HY300 Pro con consola"),
  row("P25", "Proyector HY300 Ultra"),
  { ...row("P26", "Parlante boomsbox 4 mini"), unitPrice: 150 },
  { ...row("P27", "JBL parlante Boombox 4 azul"), unitPrice: 200 },
  row("P28", "Estación de energía Ecoflow River 3"),
];

for (const channel of channels) {
  test(channel + " reduce la consulta completa a opciones disponibles sin mezclar modelos o accesorios", async () => {
    for (const [q, ids] of [
      ["Hola, el precio de sus parlantes", ["S10", "S11"]],
      ["Buenos días información sobre rablets", ["T12", "T11"]],
      ["Tables de las más económicas", ["T12"]],
      ["Relojes digitales smart", ["W12"]],
      ["Precio de la consola de juehos", ["G13"]],
      ["Gorro con ventilador", ["V21"]],
      ["HY300 pro", ["P23"]],
      ["Precio de la Boombox4", ["P27"]],
      ["Me podría mandar su catálogo de Ecoflow", ["P28"]],
    ] as const) {
      const reply = await searchSale(channel, commerce, q);
      assert.deepEqual(reply?.evidence.products.map(p => p.code), ids, q);
      assert.match(reply!.text, /S\/.*\n.*\?$/);
      if (q.includes("catálogo")) assert.match(reply!.text, /tiendavirtualsuper\.com\/catalogo/);
    }
    for (const q of ["tablets de Samsung", "No quiero tablets", "precio de sus parlantes JBL",
      "precio de la Boombox 5", "HY300 pro max", "sus parlantes en cuotas", "rablets para dibujar"])
      assert.equal(await searchSale(channel, commerce, q), undefined, q);
  });

  test(channel + " conserva la potencia y distingue una medida de una cantidad", async () => {
    const price = await searchSale(channel, [small, large], "Precio del ventilador de 30 whats el más chico");
    assert.deepEqual(price?.evidence.products.map(p => p.code), ["FV11"]);
    assert.match(price!.text, /No tengo confirmado.*pequeño.*\n.*30 W/);
    assert.doesNotMatch(price!.text, /30 unidades|48 W/);
    assert.match((await answer(channel, 'Buenas, le queda de 32"'))!.text, /Qué producto/);
    assert.match((await answer(channel, "Ya te llegó panel portátil de 48 wats"))!.text, /panel solar u otro/);
    assert.equal(await answer(channel, "ya pagué por el panel portátil de 48 wats"), undefined);
  });

  test(channel + " solo acepta SKU completos o referencias impresas inequívocas", async () => {
    const sku = row("FT12", "(FT12-S) Foco ventilador de techo");
    const other = row("FT13", "Foco ventilador de pared");
    const exact = row("FT12-S", "Ventilador de mesa");
    const check = async (msg: string, list = [sku, other]) =>
      (await searchSale(channel, list, msg))?.evidence.products.map(p => p.code);
    assert.deepEqual(await check("FT13 FT13"), ["FT13"]);
    assert.deepEqual(await check("Código FT12-S"), ["FT12"]);
    assert.deepEqual(await check("Código FT12-S", [sku, exact]), ["FT12-S"]);
    assert.deepEqual(await check("Llegó el modelo FT13"), ["FT13"]);
    assert.equal(await check("FT12-S", [sku, { ...sku, id: "FT14", code: "FT12." }]), undefined);
    for (const q of ["FT12-R", "FT12 FT13", "FT13 con envío", "ya pagué FT13", "FT13 falló", "cancelar FT13"])
      assert.equal(await check(q), undefined, q);
    const soldOut = await searchSale(channel, [row("BT19", "Audífono Bluetooth Superbuds 19", 0),
      row("BT01", "Audífono Bluetooth Superbuds 1")], "La marca es Superbuds 19 tienen?");
    assert.match(soldOut?.text ?? "", /Superbuds 19.*agotado/);
    assert.doesNotMatch(soldOut!.text, /BT01|S\//);
  });

  test(channel + " mantiene la versión de robot y separa cámaras y cargadores", async () => {
    const models = [...rows, row("C01", "Cámara robot inteligente"), row("C02", "Cargador para robot inteligente EMO")];
    const get = (msg: string) => searchSale(channel, models, msg);
    assert.deepEqual((await get("Consulta el precio del EMO"))?.evidence.products.map(p => p.code), ["R13"]);
    assert.match((await get("Precio del robot"))!.text, /robot de compañía/);
    assert.doesNotMatch((await get("Precio del robot"))!.text, /C0[12]/);
    assert.match((await get("Robot eiliko"))?.text ?? "", /Eilik.*agotado/);
    assert.equal(await get("Robot EMO1"), undefined);
  });

  test(channel + " conserva el envío y permite cambiar a recojo al indicar la cantidad", async () => {
    const start = await searchSale(channel, commerce, "Tendrán el masajeador de pies? Lo quiero con delivery");
    assert.match(start?.text ?? "", /cuántas unidades deseas para envío/i);
    const quote = await searchSale(channel, commerce, "dos", start!.text);
    assert.match(quote!.text, /Subtotal S\/ 180\.00.*\n.*distrito o ciudad/);
    assert.match(quote!.text, /envía tu pedido en https:\/\/tiendavirtualsuper\.com\/catalogo\?buscar=%23M22$/);
    const district = await searchSale(channel, commerce, "a San Juan de Lurigancho", quote!.text);
    assert.match(district?.text ?? "", /2 unidades.*\nEnvío a San Juan de Lurigancho por cotizar/);
    const invalid = await searchSale(channel, commerce.map(r => ({ ...r, slug: "../redirect" })), "dos", start!.text);
    assert.doesNotMatch(invalid!.text, /https|redirect/);
    const pickup = await searchSale(channel, commerce, "dos con recojo", start!.text);
    assert.match(pickup!.text, /recogerlo en tienda/);
  });

  test(channel + " selecciona entre tres ofertas, sin adivinar el modelo por un número aislado", async () => {
    const options = [small, large, fanModel("FV15", 60)];
    const start = await searchSale(channel, options, "Precio del ventilador foco");
    assert.match(start!.text, /Cuál te interesa/);
    const offer = (q: string) => searchSale(channel, options, q, start!.text);
    assert.match((await offer("dos del tercero"))?.text ?? "", /FV12.*2 unidades/);
    assert.match((await offer("el de 30 W"))?.text ?? "", /FV11/);
    assert.equal(await offer("3"), undefined);
    assert.equal(await offer("el más económico de los dos"), undefined);
  });
}

test("Consulta de WhatsApp con error de escritura conserva la respuesta oficial", () => {
  const contact = serviceInquiry("Tienen WhatsApp");
  assert.ok(contact);
  assert.equal(serviceInquiry("No tiene wathsap"), contact);
  assert.equal(serviceInquiry("No tiene wathsap. Por ahí mejor"), contact);
  assert.equal(serviceInquiry("Por ahí mejor"), undefined);
  assert.equal(serviceInquiry("La tablet no tiene WhatsApp"), undefined);
});

test("Informa sobre Yape y Plin sin confundir avisos de pago con intención de pagar", () => {
  for (const q of ["¿Aceptan Yape?", "¿Puedo pagar con Plin?", "Hola, qué métodos de pago tienen", "¿Reciben Yape o Plin?"]) {
    const response = serviceInquiry(q)!;
    assert.match(response, /Yape Empresa, Plin.*BCP o Interbank/);
    assert.doesNotMatch(response, /tarjeta|Culqi|pago confirmado|S\/|\d/i);
  }
  for (const q of ["ya pagué por Plin", "ya yapeé", "aceptan yape 123", "tienen plin? ya pagué", "¿cuál es su número de yape?", "¿aceptan plin? https://ejemplo.test"])
    assert.equal(serviceInquiry(q), undefined);
});

test("Da el siguiente paso para pedidos nuevos y envíos, sin confirmar pagos ni intervenir en reclamos", () => {
  assert.match(serviceInquiry("Para hacer pedido")!, /producto.*unidades/);
  assert.match(serviceInquiry("Deseo realizar un pedido")!, /precio/);
  assert.match(serviceInquiry("Hacen envío a provincia?")!, /costo.*\n.*ciudad/);
  assert.match(serviceInquiry("Realizan envíos a provincia? Desearía 1 unidad")!, /esa unidad/);
  assert.match(serviceInquiry("Hacen envíos a provincia", { ...defaults, shipping: "Cobertura según zona." })!, /^Cobertura/);
  assert.match(serviceInquiry("Si tienen play")!, /consola.*juego.*accesorio/);
  for (const q of ["mi pedido", "ya pagué quiero hacer un pedido", "quiero hacer mi pedido con una asesora",
      "pedido equivocado", "dónde está mi pedido", "hacer pedido 12345678", "hacer pedido @",
      "realizan envíos a provincia tengo un reclamo", "no llegó mi pedido", "quiero hacer un pedido y pagar"])
    assert.equal(serviceInquiry(q), undefined, q);
});

for (const channel of channels) {
  test(channel + " combina tipo, montaje, marca de la ficha y potencia sin código", async () => {
    for (const q of [target, "Hola! tienen ventiladores Opalux de 30 watts para el techo?",
      "precio del ventilador de techo con luz y control remoto Opalux de 30 W",
      "Opalux 30 vatios ventilador de techo", "30 W ventilador de techo marca Opalux"]) {
      const quote = await searchSale(channel, [...wrong, large, small], q);
      assert.deepEqual(quote?.evidence.products.map(p => p.code), [small.code], q);
      assert.match(quote!.text, /techo Opalux de 30 W.*59\.00.*\n¿Cuántas unidades/);
      assert.doesNotMatch(quote!.text, /alternativa|modelo exacto|código|48 W/i);
    }
    const options = await searchSale(channel, [large, small], "ventiladores Opalux de techo");
    assert.deepEqual(options?.evidence.products.map(p => p.code), [small.code, large.code]);
    const choice = await searchSale(channel, [large, small], "el de 30 watts", options!.text);
    assert.deepEqual(choice?.evidence.products.map(p => p.code), [small.code]);
    for (const [count,total] of [["1","59.00"],["dos","118.00"],["3","135.00"]]) {
      const result = await searchSale(channel, [large, small], count, choice!.text);
      assert.ok(result?.text.includes("Total S/ " + total));
      assert.match(result!.text, /envío o recojo/);
    }
    assert.match((await searchSale(channel, [small], "quiero 3 ventiladores de techo opalux de 30w"))!.text, /Total S\/ 135.00/);
  });

  test(channel + " conserva la oferta al cotizar, cambiar cantidad y elegir cómo recibirla", async () => {
    const inventory = [{ ...small, stockUnits: 25 }, large];
    const ask = (q: string, last?: string) => searchSale(channel, inventory, q, last);
    const start = (await ask(target))!.text;
    for (const q of ["me llevo dos", "llevaré 2", "dame 2 und.", "2 unid", "2uds", "¿y por 2 cuánto sería?",
      "a cómo me sale por dos", "cuánto sería por dos", "cuánto me sale si llevo 2", "cuánto por 2"]) {
      const result = await ask(q, start);
      assert.deepEqual(result?.evidence.products.map(p => p.code), [small.code], q);
      assert.match(result!.text, /Total S\/ 118\.00\.\n¿Prefieres envío o recojo/, q);
    }
    const terms = (await ask("¿y por mayor?", start))!.text;
    assert.match(terms, /Desde 3 unidades, S\/ 45\.00 c\/u\.\n¿Cuántas unidades/);
    for (const [q, total] of [["media docena",270],["siete",315],["una docena",540],["dos docenas",1080]] as const) {
      const result = await ask(q, terms);
      assert.ok(result?.text.replaceAll(",", "").includes("Total S/ " + total + ".00"), q);
    }
    const first = (await ask("uno", start))!.text;
    const changed = (await ask("mejor tres", first))!.text;
    assert.match(changed, /3 unidades a S\/ 45\.00 c\/u\. Total S\/ 135\.00/);
    assert.match((await ask("recojo en tienda", first))!.text, /Total S\/ 59\.00\.\n¿Qué día/);
    for (const [q, last] of [["envío", changed], ["con delivery", changed], ["quiero 3 con envío", start]]) {
      const result = (await ask(q, last))!.text;
      assert.match(result, /Subtotal S\/ 135\.00.*\n.*distrito o ciudad/);
      assert.doesNotMatch(result, /Prefieres|confirmado|reservado|gratis/i);
    }
    const edited = await searchSale(channel, [{...small, wholesalePrice: 40}], "envío", changed);
    assert.match(edited!.text, /Subtotal S\/ 120\.00/);
    const limited = await searchSale(channel, [{...small, stockUnits: 2}], "envío", changed);
    assert.match(limited!.text, /Solo quedan 2/);
    assert.doesNotMatch(limited!.text, /Total|Subtotal|distrito/);
    assert.match((await ask("sí", limited!.text))!.text, /Total S\/ 118\.00/);
    const options = (await ask("ventiladores Opalux de techo"))!.text;
    for (const [q, last] of [["me llevo 2", options], ["envío", start], ["2", first], ["-2", start], ["2 o 3", start],
      ["2.5", start], ["dos con cable", start], ["3 de otro modelo", changed], ["ya pagué 2", changed],
      ["2 a 3 unidades", start], ["no quiero 2", first], ["recojo", first + "\nOtro producto"]]) {
      assert.equal((await ask(q,last))?.evidence.resolution?.brief?.quantity, undefined, q);
    }
  });

  test(channel + " distingue la opción, los vatios y la cantidad en una oferta doble", async () => {
    const pair = [large, small];
    const both = (await searchSale(channel, pair, "ventiladores Opalux de techo"))!.text;
    const choose = (message: string, list: SearchItem[] = pair, text = both) => searchSale(channel, list, message, text);
    for (const phrase of ["la segunda opción", "el de 48", "el de 48w", "la opción 2", "quiero el segundo"]) {
      const reply = await choose(phrase);
      assert.deepEqual(reply?.evidence.products.map(p => p.code), [large.code], phrase);
    }
    for (const phrase of ["me llevo dos del primero", "2 del de 30w", "quiero dos de la primera opción"]) {
      const reply = await choose(phrase);
      assert.deepEqual(reply?.evidence.products.map(p => p.code), [small.code], phrase);
      assert.match(reply!.text, /Total S\/ 118\.00/);
    }
    for (const q of ["2", "el de 56", "me llevo 2 o 3 del primero", "2 del tercero", "el de 59"]) {
      assert.equal((await choose(q))?.evidence.resolution?.brief?.quantity, undefined, q);
      assert.equal((await choose(q))?.evidence.resolution?.brief?.chosenPower, undefined, q);
    }
    const change = both.replace("59.00", "48.00");
    assert.equal((await choose("el de 48", pair, change))?.evidence.resolution?.brief?.chosenPower, undefined);
    const cheapest = await choose("¿cuál es más barato?", [...pair, {...wrong[0], unitPrice: 10}]);
    assert.deepEqual(cheapest?.evidence.products.map(p => p.code), [small.code]);
    assert.match(cheapest!.text, /cuesta menos por unidad/);
    const quote = await choose("dos", pair, cheapest!.text);
    assert.match(quote!.text, /Total S\/ 118\.00/);
    const refresh = (otherPrice: number) => refreshResolution(cheapest!.evidence, defaults, async refs =>
      refs.map(r => mapAssistantProduct(r.code === large.code ? {...large,unitPrice:otherPrice} : small, "S/")));
    assert.equal((await refresh(120))?.text, cheapest!.text);
    assert.equal(await refresh(40), undefined);
    assert.equal(await choose("el más económico", [small,{...large,unitPrice:59}]), undefined);
    assert.equal(await choose("el más económico", [small,{...large,stockUnits:0}]), undefined);
    const swapped = await choose("el más económico", [small,{...large,unitPrice:42}]);
    assert.deepEqual(swapped?.evidence.products.map(p => p.code), [large.code]);
  });

  test(channel + " ofrece otra potencia con confirmación, conserva montaje, marca y presupuesto", async () => {
    const catalog = [...wrong, { ...small, stockUnits: 0 }, large, fanModel("FV22", 70)];
    const option = await searchSale(channel, catalog, target);
    assert.deepEqual(option?.evidence.products.map(p => p.code), [large.code]);
    assert.match(option!.text, /30 W.*alternativa.*\n.*techo Opalux de 48 W.*120\.00.*\n¿Te sirve/);
    assert.doesNotMatch(option!.text, /Total|agotado/);
    const yes = await searchSale(channel, catalog, "sí", option!.text);
    assert.match(yes!.text, /FV12.*\n¿Cuántas unidades/);
    const budget = await searchSale(channel, catalog, target + " hasta S/ 60");
    assert.equal(budget?.evidence.products.length, 0);
    assert.doesNotMatch(budget!.text, /120|FV1/);
    const different = await searchSale(channel, [{ ...small, stockUnits: 0 }, fanModel("FV24", 30, "Otra")], target);
    assert.match(different!.text, /esa marca.*\n.*Otra de 30 W.*\n¿Te sirve/);
    const changed = { ...large, technicalSpecs: large.technicalSpecs.replace("Techo", "Mesa") };
    assert.equal(briefText(option!.evidence.resolution!.brief!, [mapAssistantProduct(changed, "S/")]), undefined);
  });
}

test("El tamaño del parlante y su marca se cruzan sin mezclar accesorios ni micrófonos", async () => {
  const speaker = { ...row("PA10", 'Parlante BT con micrófono 8"'), technicalSpecs: "Marca: Greatnice" };
  const found = await searchSale("WEB", [speaker,
    { ...speaker, name: 'Parlante 18"', code: "PA11", id: "PA11" },
    { ...speaker, name: 'Micrófono para parlante de 8"', code: "PA12", id: "PA12" }],
    "parlante Bluetooth Greatnice de 8 pulgadas");
  assert.deepEqual(found?.evidence.products.map(p => p.code), ["PA10"]);
  assert.match(found!.text,/Greatnice.*PA10.*\n¿Cuántas/);
});

test("Conserva las condiciones y no usa un número como una potencia aproximada", async () => {
  for (const q of [target + " sin luz", target + " y un parlante", target + " garantía", "asesora " + target,
    target + " por mayor", target + " modelo XZ43", "ventilador de techo Opalux 1,30 W",
    "necesito soporte para " + target, "cargador opalux 30W", "ventilador de techo Opalux 30 V"]) {
    assert.equal(await searchSale("WEB", [small, large], q), undefined, q);
  }
  for (const spec of ["Montaje: Pared", "Montaje: Techo\nMontaje: Mesa", "Incluye: soporte para techo"]) {
    const bad = { ...small, technicalSpecs: spec + "\nMarca: Opalux" };
    assert.ok(!(await searchSale("WEB", [bad], target))?.evidence.products.length);
  }
});

for (const channel of channels) {
  test(channel + " mantiene el modelo al cotizar cantidades y al responder varias preguntas", async () => {
    const deps = {
      findFacts: reviewFacts, compose: async () => assert.fail("La cotización debe ser verificable"),
      guidance: { ...guidanceSources, identities: async () => rows,
        refresh: async (items: {id?: string}[]) => items.map(item => mapAssistantProduct(rows.find(r => r.id === item.id)!, "S/")),
      },
    };
    const quote = (message: string) => prepareDraft({ channel, recentMessages: [], message }, deps, defaults);
    const limited = await quote("robot inteligente Loona 3 unidades");
    assert.match(limited.text ?? "", /Loona.*No hay 3/);
    assert.doesNotMatch(limited.text ?? "", /Looi/);
    const multi = await quote("precio del robot inteligente Eilik y dirección");
    assert.match(multi.text ?? "", /Eilik/i);
    assert.match(multi.text ?? "", /Abancay/);
    assert.doesNotMatch(multi.text ?? "", /R10|R11|R13/);
    const unknown = await quote("Precio del robot inteligente Zorix");
    assert.doesNotMatch(unknown.text ?? "", /S\//);
    assert.match(unknown.text ?? "", /foto|código/);
    const accessory = await quote("Quiero una funda para el robot inteligente Loona");
    assert.doesNotMatch(accessory.text ?? "", /S\//);
    const gift = await quote("Precio de RGLO-0130");
    assert.doesNotMatch(gift.text ?? "", /agotado|no está disponible|S\//);
    assert.match(gift.text ?? "", /verificar/);
  });
  test(channel + " distingue los modelos antes de recomendar la familia", async () => {
    const missing = await answer(channel, "Buenos días disculpe me podría decir el precio del robot inteligente EILIK");
    assert.match(missing?.text ?? "", /Eilik.*agotado/);
    assert.doesNotMatch(missing!.text, /S\/|Looi|EMO/);
    const splitCode = await answer(channel, "Precio de P00333-422");
    assert.deepEqual(splitCode?.evidence.products.map(p => p.code), ["P00333-422"]);
    assert.equal(await answer(channel, "Mi celular es 999 999 999"), undefined);
    for (const [model, code] of [["Loona", "R11"], ["EMO2", "R13"], ["Ebo Se", "R14"], ["YAM-10-22", "R15"]]) {
      const reply = await answer(channel, "Precio del robot inteligente", model);
      assert.deepEqual(reply?.evidence.products.map(p => p.code), [code]);
    }
  });
  test(channel + " conserva producto y medidas aunque el saludo esté abreviado", async () => {
    const msg = 'Bs días, cual es el precio de la tela para proyector de 120" o 150"';
    const reply = await answer(channel, msg);
    assert.deepEqual(reply?.evidence.products.map(p => p.code), ["P10"]);
    assert.match(reply!.text, /150 pulgadas no tengo disponibilidad confirmada/);
    const fans = await answer(channel, "Hay ventiladores de 16 o 18 pulgadas");
    assert.deepEqual(fans?.evidence.products.map(p => p.code), ["V10", "V11"]);
    const brand = await answer(channel, "Ventilador Chen de 18 pulgadas cuánto es el precio");
    assert.match(brand?.text ?? "", /18 pulgadas no tengo disponibilidad confirmada/);
    assert.match(brand!.text, /alternativa/i);
    assert.deepEqual(brand!.evidence.products.map(p => p.code), ["V10"]);
  });
}

test("El saludo no crea una segunda cotización y se conserva BS en los modelos", () => {
  const lines = (message: string) => requests({ channel: "WEB", recentMessages: [], message }, defaults)?.lines ?? [];
  assert.ok(!lines("Bs días, precio de un televisor").some(line => /bs/i.test(line.query)));
  assert.ok(lines("Bs días, precio de 3 unidades del BS-1234").some(line => line.code === "BS-1234"));
});
test("Conserva los dos colores de un código con barra", () => {
  const mouse = row("O938-GRIS/BLANCO", "Mouse gamer");
  assert.ok(matchesVariant("precio de O938-GRIS/BLANCO", mouse));
  assert.ok(!matchesVariant("O938-GRIS/NEGRO", mouse));
  assert.ok(!matchesVariant("O938-GRIS/BLANCO", row("O938-GRIS", "Mouse")));
});

test("Un código completo tiene prioridad sobre palabras comunes, colores y códigos sin puntuación", async () => {
  const codes = ["BT454.", "BT454", "TF-D31-1", "O429-LIGHT GOLD", "N53-S", "SU-AU10", "101-16", "05703", "O 926"];
  const inventory = codes.map(code => row(code, "Artículo " + code));
  const get = (message: string) => productGallery(message, async () => inventory, async records =>
    records.map(r => mapAssistantProduct(inventory.find(p => p.id === r.id)!, "S/")));
  for (const code of codes) {
    const answer = await get("Precio de " + code.toLowerCase());
    assert.deepEqual(answer?.products?.map(r => r.code), [code], code);
  }
  assert.ok(!(await get("hasta 1147 soles"))?.products?.length);
  assert.ok(!(await get("ya pagué por BT454"))?.products?.length);
  assert.ok(!(await get("05703"))?.products?.length);
});
test("Una medida no anula restricciones ni preguntas pendientes", async () => {
  for (const msg of ["Ya pagué el ventilador de 18 pulgadas", "Ventilador de 18 pulgadas y envío",
    "Ventilador de 18 pulgadas con 50 soles", "Ventilador de 16.5 pulgadas", "Quiero 3 ventiladores de 18 pulgadas",
    "Necesito una funda para el robot inteligente Loona", "Robot inteligente Loona y Eilik"]) {
    assert.equal(await answer("MESSENGER", msg), undefined, msg);
  }
});

const shortRows = [
  { ...row("T12", "Foco luz LED ventilador de techo", 3), unitPrice: 49 },
  { ...row("T13", "Ventilador de torre"), unitPrice: 72 },
  { ...row("T14", "Ventilador de mesa"), unitPrice: 18 },
  row("T15", "Ventilador de pared", 0),
  row("T16", "Reloj de pared"),
  row("T17", "Soporte de pared para ventilador"),
  row("T18", "Foco con forma de ventilador de techo"),
  row("A10", "Audífono Bluetooth duplicado"),
  row("A11", "Audífono Bluetooth de vincha"),
  row("A12", "Audífono Bluetooth con pantalla"),
  row("A13", "Audífono con cable"),
  row("P21", "Parlante con micrófono K12"),
  row("P22", "Micrófono para parlante"),
];

test("El montaje verificado permite encontrar un ventilador aunque no esté en el título", () => {
  const item = { ...row("FA10", "Ventilador industrial de 18 pulgadas con 5 aspas"),
    technicalSpecs: "- **Montaje:** Pared, mesa y pedestal\n- **Potencia:** 160 W" };
  const request = briefInquiry("ventiladores de pared")!;
  const result = briefOptions(request, [...shortRows, item], 2)!;
  assert.deepEqual(result.items.map(r => r.code), ["FA10"]);
  assert.match(briefText(result.offer, [mapAssistantProduct(item, "S/")])!, /Montaje en pared.*\n.*FA10/);
  for (const spec of ["No apto para pared", "Montaje: mesa", "Montaje: pared sin confirmar",
    "Incluye: base para pared", "Montaje: pared\nMontaje: no apto para pared"]) {
    const edited = { ...item, technicalSpecs: spec };
    assert.equal(briefText(result.offer, [mapAssistantProduct(edited, "S/")]), undefined);
    assert.ok(!briefOptions(request, [...shortRows, edited], 2)?.items.some(r => r.code === item.code));
  }
});

test("El control remoto y el montaje se verifican juntos incluso si cambia la ficha", () => {
  const data = "- **Montaje:** Techo\n- **Control:** Control remoto";
  const fan = { ...row("FA62", "Mini ventilador con luz"), technicalSpecs: data };
  const request = briefInquiry("ventilador de techo con control")!;
  const choice = briefOptions(request, [...shortRows, fan], 2)!;
  assert.deepEqual(choice.items.map(x => x.code), ["FA62"]);
  const card = mapAssistantProduct(fan, "S/");
  assert.match(briefText(choice.offer, [card])!, /Montaje en techo · Control remoto/);
  for (const spec of ["Control: sin control remoto", "Control: control remoto opcional",
    "Control: control remoto\nControl: manual", "Accesorios: control remoto"]) {
    const edited = { ...fan, technicalSpecs: "Montaje: Techo\n" + spec };
    assert.equal(briefText(choice.offer, [mapAssistantProduct(edited, "S/")]), undefined);
    assert.ok(!briefOptions(request, [...shortRows, edited], 2)?.items.some(x => x.code === fan.code));
  }
});

test("Responde con el campo exacto de la ficha y descarta valores contradictorios", async () => {
  const card = mapAssistantProduct({ ...row("FA62", "Ventilador"), technicalSpecs:
    "- **Velocidad:** 3 velocidades\n- **Potencia declarada:** 50 W\n- **Autonomía máxima:** Hasta 6 h" }, "S/");
  const offline = async () => new Response(null, { status: 503 });
  for (const [question, expected] of [["¿Cuántas velocidades tiene?", "3 velocidades"], ["¿Qué potencia tiene?", "50 W"],
    ["¿Cuánto dura la batería?", "Hasta 6 h"]]) {
    const focus = await questionFocus(card, question, [], offline);
    assert.ok(detailById(card, focus?.detail)?.includes(expected));
    assert.equal(detailById({ ...card, technicalSpecs: null }, focus?.detail), undefined);
  }
  const other = { ...card, technicalSpecs: card.technicalSpecs + "\nVelocidad: 5 velocidades" };
  assert.equal((await questionFocus(other, "¿Cuántas velocidades tiene?", [], offline))?.detail, undefined);
});

test("Una pregunta técnica breve exige una sola ficha publicada y un campo comprobable al enviar", () => {
  const fan = { ...row("FA62", "Ventilador de techo"), technicalSpecs: "- **Velocidad:** 3 velocidades" };
  const card = { ...mapAssistantProduct(fan, "S/"), published: "Ventilador de techo",
    specifications: [{name:"Velocidad", value:"3 velocidades"}] };
  const previous = briefText({query:"ventilador"}, [card])!;
  const fromHistory = (q: string, text = previous) => offerReply(q, [
    { content: q, createdAt:new Date() }, { content:text, createdAt:new Date(), astraReply:true, direction:"OUTBOUND" },
  ] as Turn[], 3);
  const choice = fromHistory("cuantas velocidades tiene")!;
  assert.deepEqual(choice, {code:"FA62", fact:"speed"});
  assert.deepEqual(fromHistory("cuantas velocidades tiene el fa62"), choice);
  assert.equal(fromHistory("cuantas velocidades tiene y consume poco"), undefined);
  assert.equal(fromHistory("cuantas velocidades tiene", "FA62"), undefined);
  const request = {query:choice.code, fact:choice.fact};
  assert.match(briefText(request, [card])!, /Tiene 3 velocidades.*\n.*FA62.*\n¿Cuántas unidades/);
  for (const change of [{published:null}, {stockUnits:0}, {unitPriceValue:1}, {technicalSpecs:"Velocidad: 5 velocidades"},
    {specifications:[...card.specifications,...card.specifications]}]) assert.equal(briefText(request,[{...card,...change}]),undefined);
  assert.equal(briefText(request,[card,card]),undefined);
});

function shortSale(channel: AstraChannel, q: string, bot = "", previous = "", age = 1000) {
  const turns = [q, bot, previous].filter(Boolean).map((content, i): Turn => ({
    id: String(i), content, messageType: "TEXT", senderType: i === 1 ? "AGENT" : "CUSTOMER",
    astraReply: i === 1, direction: i === 1 ? "OUTBOUND" : "INBOUND", status: "sent",
    createdAt: new Date(Date.now() - i * age),
  }));
  return resolveSales(channel, "test", turns, defaults, {
    identities: async () => shortRows,
    currentOptions: async records => records.map(r => mapAssistantProduct(shortRows.find(p => p.id === r.id)!, "S/")),
    observePhoto: async () => assert.fail("Solo texto"),
  });
}
for (const channel of channels) {
  test(channel + " busca por uso y distingue montaje en pared, en techo y alternativas sin pedir códigos", async () => {
    const wall = await shortSale(channel, "Hola, tienen ventiladores de pared?");
    assert.match(wall?.text ?? "", /No tengo confirmado.*pared.*\nComo alternativa.*torre/);
    assert.deepEqual(wall?.evidence.products.map(p => p.code), ["T13"]);
    assert.doesNotMatch(wall!.text, /foto|código|modelo exacto|reloj/i);
    const both = await shortSale(channel, "ventilador de pared o de techo");
    assert.deepEqual(both?.evidence.products.map(p => p.code), ["T12"]);
    assert.match(both!.text, /pared.*\nFoco ventilador de techo.*49\.00/);
    const cheap = await shortSale(channel, "ventilador para la pared hasta S/ 50");
    assert.deepEqual(cheap?.evidence.products.map(p => p.code), ["T14"]);
    const unknown = await shortSale(channel, "de pared");
    assert.match(unknown?.text ?? "", /Qué producto/);
    assert.equal(unknown!.evidence.products.length, 0);
    const stock = [...shortRows, row("T19", "Ventilador de pared")];
    assert.deepEqual(briefOptions(briefInquiry("ventiladores de pared")!, stock, 2)?.items.map(i => i.code), ["T19"]);
  });

  test(channel + " recuerda el uso y calcula la cantidad solo después de una oferta de Astra", async () => {
    const start = await shortSale(channel, "algo para el calor");
    assert.deepEqual(start?.evidence.products.map(p => p.code), ["T14", "T13"]);
    const second = await shortSale(channel, "el segundo", start!.text, "algo para el calor");
    assert.deepEqual(second?.evidence.products.map(p => p.code), ["T13"]);
    const ceiling = await shortSale(channel, "de techo", start!.text, "algo para el calor");
    assert.deepEqual(ceiling?.evidence.products.map(p => p.code), ["T12"]);
    const two = await shortSale(channel, "2", ceiling!.text, "de techo");
    assert.match(two?.text ?? "", /Total S\/ 98\.00.*\n.*envío o recojo/);
    const extra = await shortSale(channel, "quiero cuatro", ceiling!.text, "de techo");
    assert.match(extra?.text ?? "", /Solo quedan 3/);
    assert.doesNotMatch(extra!.text, /Total/);
    assert.equal(await shortSale(channel, "2", ceiling!.text, "de techo", 30 * 60_000), undefined);
    assert.equal(await shortSale(channel, "ya pagué", ceiling!.text), undefined);
    assert.equal(await shortSale(channel, "ventilador de techo sin luz"), undefined);
  });

  test(channel + " cotiza hasta dos coincidencias con una sola pregunta para avanzar", async () => {
    const audio = await shortSale(channel, "tienen audífonos inalámbricos");
    assert.deepEqual(audio?.evidence.products.map(p => p.code), ["A11", "A12"]);
    assert.equal(audio!.text.match(/\?/g)?.length, 1);
    assert.ok(audio!.text.length < 190);
    const speaker = await shortSale(channel, "parlantes con micrófono");
    assert.deepEqual(speaker?.evidence.products.map(p => p.code), ["P21"]);
  });
}

import { webBrowseFilter, webGalleryTopic } from "./astra-catalog-search";
import { selectWebCategoryPhotos } from "./astra-sales-photos";
import { catalogPhotoCode } from "./telegram-product-image";

test("Chat Web · catálogo visual también con saludo y respuesta antigua de dos fichas", () => {
  const request = "HOLA CATALOGO DE DRONES";
  const link = "https://tiendavirtualsuper.com/catalogo?buscar=drone";
  const legacy = ["Catálogo digital con precios",link,"Drone E88 E88 PRO (N157) a S/ 45.00.",
    "Drone E99 PRO (N907) a S/ 45.00.","¿Cuál te interesa para tu pedido?"].join("\n");
  const codes = ["N157","N907"];
  assert.deepEqual(webGalleryTopic(request,legacy,codes),{filter:"drone",complete:false});
  assert.deepEqual(webGalleryTopic(request,link,codes),{filter:"drone",complete:true});
  assert.equal(webGalleryTopic(request,legacy.replace("drone","tablet"),codes), undefined);
  assert.equal(webGalleryTopic(request,legacy,[]), undefined);
  assert.equal(webGalleryTopic("precio de drones",legacy,codes),undefined);
  assert.equal(webGalleryTopic(request,legacy+"\nConfirma tu pago",codes),undefined);
});

test("Chat Web · misma regla por categoría y exclusión de preguntas y pedidos", () => {
  for (const [q,filter] of [
    ["Hola, catálogo de drones","drone"],["deseo ver drones disponibles","drone"],
    ["muéstrame ventiladores","ventilador"],["Catálogo de parlantes","parlante"],
    ["tienes audífonos?","audifono"],["fotos de proyectores","proyector"],
    ["ver tablets","tablet"],["robots","robot"]]) assert.equal(webBrowseFilter(q),filter,q);
  for (const q of ["quiero 3 drones","¿cuánto cuesta?","¿tiene stock de drones?","¿cuántos watts tiene el N1009?",
    "catalogo de drones hasta 60","pago","catalogo en PDF","N1009","drones sin fotos","quiero hablar con un asesor"])
    assert.equal(webBrowseFilter(q),undefined,q);
});

test("Chat Web · hasta cinco códigos distintos con foto vigente, sin mezclar categorías", async () => {
  const valid=Array.from({length:7},(_,i)=>({...row("D"+(20+i),"Drone PRO "+i),
    localImageUrl:"/uploads/products/erp-d"+(20+i)+"-abcd1234.webp",media:[]}));
  const items = [row("A10","Drone sin foto"),row("A11","Drone agotado",0),row("A12","Parlante"),
    valid[0],...valid];
  const db={product:{findMany:async({where}:{where:{code:{in:string[]}}})=>
    items.filter(p=>where.code.in.includes(p.code)&&p.stockUnits>0)}} as unknown as Parameters<typeof selectWebCategoryPhotos>[2];
  const photos=await selectWebCategoryPhotos("drone",items,db);
  assert.deepEqual(photos.map(p=>catalogPhotoCode(p.url)),["D20","D21","D22","D23","D24"]);
  assert.equal((await selectWebCategoryPhotos("drone",valid.slice(0,2),db)).length,2);
});
