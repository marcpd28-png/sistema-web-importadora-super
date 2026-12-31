import assert from "node:assert/strict";
import test from "node:test";
import { catalogKey, catalogLine, catalogScope, groupWebProducts, galleryGroups, photoCategoryKeys, type WebProduct } from "./web-catalog";
import { chatPhotoFallback } from "./telegram-product-image";

test("Chat Web recupera el archivo exacto del mensaje aunque la ficha ya no esté publicada", () => {
  for (const [key, file] of [
    ["4e32353839", "erp-n2589-ade3677a2bb1.webp"],
    ["4e32353330", "erp-n2530-0b7e52769c63.webp"],
    ["412f42", "segunda-vista.jpg"],
  ]) {
    const original = chatPhotoFallback("/api/catalogo/fotos/" + key + "/" + file);
    assert.equal(original, "/uploads/products/" + file);
    assert.equal(chatPhotoFallback(original), null);
  }
});

test("El respaldo excluye adjuntos privados, vistas editadas, rutas ajenas y archivos no válidos", () => {
  for (const url of [
    "/api/admin/messages/123/media?preview=1",
    "/api/admin/social/messenger/attachments/123?preview=1",
    "https://example.org/api/catalogo/fotos/41/a.jpg",
    "/api/telegram/product-image/N2530",
    "/api/catalogo/fotos/4e3838/superbot-n88-ac5a04f80643-v1.jpg",
    "/api/catalogo/fotos/41/../../otro.jpg",
    "/api/catalogo/fotos/41/%2e%2e%2fotro.jpg",
    "/api/catalogo/fotos/41/imagen.jpg?x=1",
    "/api/catalogo/fotos/41/sin-foto.jpg",
    "/api/catalogo/fotos/41/doc.pdf",
  ]) assert.equal(chatPhotoFallback(url), null, url);
});

const item: WebProduct = {
  id: "1", name: "Audífonos", code: "BT-405", category: "Audio", image: null,
  price: 45, wholesale: 39, min: 3, stock: 8,
};

test("el catálogo agrupa todas las referencias y reconoce búsquedas sin tildes o guiones", () => {
  const rows = Array.from({ length: 327 }, (_, i) => ({ ...item, id: String(i), code: "BT-" + i }));
  const groups = groupWebProducts([...rows, { ...item, category: "Hogar" }]);
  assert.deepEqual(groups.map(group => group.items.length), [327, 1]);
  assert.equal(catalogKey(item.name), "audifonos");
  assert.equal(catalogKey(item.code), "bt405");
});

test("el selector y el enlace usan los mismos grupos, cantidades y referencias", () => {
  const rows = ["PARLANTES", "Parlantes", "Ventiladores y climatización", "Cocina"]
    .map((category, i) => ({ ...item, id: String(i), code: String(i), category }));
  const all = catalogScope(rows, []);
  assert.equal(all.groups.length, 3);
  assert.equal(all.products.length, 4);
  assert.equal(all.groups[0].name, "Parlantes");
  const shared = catalogScope(rows, ["parlantes", "parlantes", "ventiladoresyclimatizacion"]);
  assert.equal(shared.groups.length, 2);
  assert.deepEqual(shared.products.map(p => p.code), ["0", "1", "2"]);
  assert.deepEqual(catalogScope(rows, ["agotados"]), { groups: [], products: [] });
  assert.equal(catalogScope(rows, ["agotados", "cocina"]).products.length, 1);
});

test("la selección usa el mínimo mayorista, respeta el stock y considera unidades y cajas del carrito", () => {
  assert.equal(catalogLine(item, [], 2).subtotal, 90);
  assert.equal(catalogLine(item, [], 3).subtotal, 117);
  const cart = [
    { code: item.code, mode: "box" as const, quantity: 1, unitsPerBox: 4 },
    { code: item.code, mode: "unit" as const, quantity: 2, unitsPerBox: 4 },
  ];
  assert.equal(catalogLine(item, cart, 1).price, 39);
  assert.equal(catalogLine(item, cart, 5).quantity, 2);
  assert.equal(catalogLine({ ...item, stock: 0 }, [], 1).quantity, 0);
  assert.equal(catalogLine({ ...item, wholesale: null }, [], 3).subtotal, 135);
});


test("ASTRA pone un único cierre después de la última ficha, incluso sin una frase reconocida", () => {
  const parent="astra-web-"+"a".repeat(64);
  const photo=(index:number,code="N"+index)=>({id:parent+"-photo-"+index,agent:true,text:code,
    catalogPhoto:"/api/telegram/product-image/"+code});
  for(const n of [1,2,3,4,5,7]){
    const rows=Array.from({length:n},(_,i)=>photo(i));
    const {groups,hidden}=galleryGroups(rows);
    assert.equal(groups.size,1);
    assert.equal([...groups.get(parent)!.values()].at(-1),rows[Math.min(n,5)-1].id);
    assert.equal(hidden.size,Math.max(0,n-5));
  }
  const {groups,hidden}=galleryGroups([photo(0),photo(1,"N0"),photo(2),
    {...photo(3),agent:false},{...photo(4),id:"humano"},{...photo(5),text:"N99"}]);
  assert.deepEqual([...groups.get(parent)!.keys()],["N0","N2"]);
  assert.deepEqual([...hidden],[photo(1).id]);
});

test("tres fichas abren la categoría completa vigente sin mezclar productos de otras categorías",()=>{
  const rows=Array.from({length:9},(_,i)=>({...item,code:"P"+i,category:i<8?"Cocina":"Audio"}));
  const keys=photoCategoryKeys(rows,["P1","P2","P3"]);
  assert.deepEqual(keys,["cocina"]);
  assert.equal(catalogScope(rows,keys).products.length,8);
  assert.deepEqual(photoCategoryKeys(rows,["P3","P8"]),["cocina","audio"]);
  assert.deepEqual(photoCategoryKeys(rows,["retirado"]),[]);
});

import { galleryRequest, gallerySelection, gallerySelectionLabel, validGalleryCodes, galleryIntro, webCatalogInboxMessages, webCatalogMessages } from "./web-catalog";

test("Chat Web entrega la ficha de Astra sin título, precio o código, incluso al recuperar historial", () => {
  const id = "astra-web-" + "a".repeat(64);
  const offer = { id, agent: true, text: "Mini ventilador (N1153)\nS/ 19.00 por unidad. Desde 3 unidades, S/ 15.00 c/u." };
  const photo = { id: id + "-photo-0", agent: true, catalogPhoto: "/api/catalogo/fotos/4e31313533/erp-n1153.webp", text: "N1153" };
  const wholesale = { id: "general", text: "El precio mayorista aplica desde 3 unidades del mismo modelo." };
  assert.deepEqual(webCatalogMessages([offer, photo, wholesale]), [{...offer, text:""}, {...photo, text:""}, wholesale]);
  const separatePage = { ...offer, photoOnly: true };
  assert.deepEqual(webCatalogMessages([separatePage]), [{...separatePage, text:""}]);
  assert.deepEqual(webCatalogMessages([offer, wholesale]), [offer, wholesale]);
});

test("En una búsqueda solo se muestran las fotos verificadas, nunca se oculta el precio solicitado ni una aclaración", () => {
  const card = "Scooter eléctrico Xiaomi 6 Ultra (O1009) a S/ 3199.00.\n¿Cuántas unidades te gustaría llevar?";
  for (const raw of ["Scooters xiomi 6 ultra", "Tienes scooter Xiaomi 6 Ultra", "Sí", "Fotos del Xiaomi"]) {
    assert.equal(galleryIntro(raw, card, ["O1009"]), true, raw);
  }
  for (const raw of ["Cotizar Xiaomi", "Cotízame el Xiaomi", "precio", "¿Cuánto vale?", "Costo del scooter", "¿A cómo el Xiaomi?", "1 unidad"]) {
    assert.equal(galleryIntro(raw, card, ["O1009"]), false, raw);
  }
  for (const note of ["Por ahora está agotado.", "Este modelo no está disponible.", "¿Es este el modelo que buscas?", "¿Qué versión buscas?"]) {
    assert.equal(galleryIntro("Scooter", note + "\n" + card, ["O1009"]), false, note);
  }
  assert.equal(galleryIntro("Scooter", card, []), false);
  const choices = "1. Ventilador de mesa (VM120) a S/ 50\n2. Ventilador de techo (VM121) a S/ 65\n¿Cuál prefieres?";
  assert.equal(galleryIntro("Quiero 2 ventiladores", choices, ["VM120","VM121"], 2), false);
  assert.equal(galleryIntro("Quiero dos ventiladores", choices, ["VM120","VM121"], 2), false);
  assert.equal(galleryIntro("Ventiladores", choices, ["VM120","VM121"], 1), true);
});
test("Parlantes JBL muestra solo las tres imágenes al cliente y en la bandeja, incluso si repite la consulta", () => {
  const id = "astra-" + "b".repeat(64);
  const codes = ["O1008", "O1083-BLANCO", "O1083-NEGRO"];
  const lines = [
    "Parlante JBL partybox 330 black 003757 (O1008) a S/ 2199.00 por unidad.",
    "Parlante JBL party BOX 130 original 200W (O1083-BLANCO) a S/ 1349.00 por unidad.",
    "Parlante JBL party BOX 130 original 200W (O1083-NEGRO) a S/ 1349.00 por unidad.",
    "¿Qué modelo te interesa?",
  ];
  const photos = codes.map((code, i) => ({
    id: id + "-photo-" + i, agent: true, text: code, catalogPhoto: "/api/telegram/product-image/" + code,
  }));
  for (const raw of ["Parlantes jbl", "Hola\nParlantes jbl\nParlantes jbl"]) {
    for (const text of [lines.join("\n"), lines.join(" ")]) {
      const photoOnly = galleryIntro(raw, text, codes);
      assert.equal(photoOnly, true);
      const messages = webCatalogMessages([{id, agent:true, text, photoOnly}, ...photos]);
      assert.ok(messages.every(m => m.text === ""));
      const bot = { direction: "OUTBOUND", senderType: "BOT" };
      const inbox = webCatalogInboxMessages([
        {...bot, id, content:text, metadata:{photoOnly}, messageType:"TEXT", mediaUrl:null},
        ...photos.map(p => ({...bot, id:p.id, content:p.text, metadata:null, messageType:"IMAGE", mediaUrl:p.catalogPhoto})),
      ]);
      assert.deepEqual(inbox.map(m => [m.mediaUrl, m.content]), photos.map(p => [p.catalogPhoto, ""]));
    }
  }
});

test("La galería depende de las fotos, sin exigir códigos, precios ni un cierre específico", () => {
  for (const [raw, text, codes] of [
    ["Lámparas", "¿Qué modelo le interesa?", ["L01", "L02"]],
    ["Ventilador", "Ventilador de mesa (V1) a S/ 65.00.\n¿Es el modelo que buscas?", ["V1"]],
    ["Mochilas", "Mira estos diseños. ¿Qué variante prefieres?", ["M1", "M2"]],
    ["Relojes", "Te comparto los diseños disponibles.", ["R1"]],
    ["Audífonos", "¿Cuál prefieres?", ["BT454.", "BT454"]],
  ] as const) {
    assert.equal(galleryIntro(raw, text, [...codes]), true, raw);
    assert.equal(galleryIntro(raw, text, []), false, raw);
    assert.equal(galleryIntro(raw, "No hay stock.\n" + text, [...codes]), false, raw);
    assert.equal(galleryIntro(raw, text + "\n¿Confirmas tu pedido?", [...codes]), false, raw);
  }
});

test("La consulta de drones muestra las dos fichas sin listado ni pregunta de cierre", () => {
  const codes = ["N157", "N907"];
  const list = "Drone E88 E88 PRO (N157) a S/ 45.00.\nDrone E99 PRO (N907) a S/ 45.00.";
  for (const closing of ["¿Cuál te interesa para tu pedido?", "¿Cuál le interesa para su pedido?"]) {
    const text = list + "\n" + closing;
    const photoOnly = galleryIntro("¿Tienen drones?", text, codes);
    assert.equal(photoOnly, true);
    const id = "astra-" + "d".repeat(64);
    const photos = codes.map((code, i) => ({
      id: id + "-photo-" + i, agent: true, text: code, catalogPhoto: "/api/telegram/product-image/" + code,
    }));
    const messages = webCatalogMessages([{id, agent:true, text, photoOnly}, ...photos]);
    assert.deepEqual(messages.map(m => m.text), ["", "", ""]);
    assert.equal(galleryIntro("Drones", text, []), false);
    assert.equal(galleryIntro("Drones", "Tu pedido está listo.\n" + text, codes), false);
    assert.equal(galleryIntro("Cotízame los drones", text, codes), false);
  }
});

test("Chat Web conserva respuestas con texto y recupera avisos de stock de galerías anteriores", () => {
  const id = "astra-web-" + "a".repeat(64);
  const notice = "No tengo stock confirmado de EMO Go Home. Estas son alternativas de compañía.";
  const offer = { id, agent: true, text: notice + "\n1. Robot EMO1 (QAEM0) · S/ 290.00", photoOnly: true };
  const photo = { id: id + "-photo-0", agent: true, text: "QAEM0", catalogPhoto: "/api/telegram/product-image/QAEM0" };
  const explicit = { ...offer, photoOnly: false };
  assert.deepEqual(webCatalogMessages([explicit, photo])[0], explicit);
  assert.deepEqual(webCatalogMessages([offer])[0], { ...offer, photoOnly: false, text: notice });
});

test("La bandeja Web muestra las fotos antiguas sin códigos ni el texto interno de la galería", () => {
  const id = "astra-web-" + "a".repeat(64);
  const offer = { id, content: "¿Cuál prefieres?\n1. JBL (O894-NEGRO) · S/ 199.00", metadata: {photoOnly:true},
    direction: "OUTBOUND", senderType: "BOT", messageType: "TEXT", mediaUrl: null };
  const photo = { ...offer, id: id + "-photo-0", content: "O894-NEGRO", metadata: null,
    messageType: "IMAGE", mediaUrl: "/api/telegram/product-image/O894-NEGRO" };
  const price = { ...offer, content: "S/ 199.00 por unidad.", metadata: {photoOnly:false} };
  const advisorPhoto = { ...photo, id: "advisor-photo", senderType: "AGENT", content: "Disponible para recojo" };
  const customerPhoto = { ...photo, direction: "INBOUND", senderType: "CUSTOMER", content: "Este es mi parlante" };
  assert.deepEqual(webCatalogInboxMessages([offer,photo,price,advisorPhoto,customerPhoto]),
    [{...photo,content:""},price,advisorPhoto,customerPhoto]);
});
import { matchesFilter, webBrowseFilter } from "./astra-catalog-search";

test("Galería para consultas sin pedido, conserva el orden y admite cinco modelos",()=>{
  const codes = ["N2450","N2447","N2449","N2452","N2451"];
  const raw = galleryRequest(codes)!;
  assert.deepEqual(gallerySelection(raw),codes);
  assert.equal(galleryRequest([]),undefined);
  assert.equal(galleryRequest([...codes,"N1000"]),undefined);
  assert.equal(galleryRequest(["N2447","N2447"]),undefined);
  assert.equal(gallerySelection("Comprar N2447"),undefined);
  assert.equal(galleryIntro(raw,"Fotos del catálogo",codes),true);
  assert.equal(galleryIntro(raw,"Fotos del catálogo",[]),false);
});

test("Reconoce una lista de códigos fotográficos sin quitar el punto del SKU", () => {
  const codes = ["BT454.","AU212","BT201","BT20"];
  assert.deepEqual(gallerySelection("Muéstrame las fotos de BT454., AU212, BT201, BT20"), codes);
  assert.deepEqual(gallerySelection("¿Envíame fotos de bt454., AU212, BT201 y BT20?"), ["bt454.",...codes.slice(1)]);
  assert.deepEqual(gallerySelection("Fotos de o237-azul., o938-negro/blanco y kaperh 220"), ["o237-azul.", "o938-negro/blanco", "kaperh 220"]);
  assert.equal(gallerySelection("Muéstrame las fotos de parlantes JBL"), undefined);
  assert.equal(gallerySelection("Muéstrame las fotos de BT201 y el precio"), undefined);
});

test("Reconoce solicitudes de una foto o imagen con el SKU exacto", () => {
  for (const [message, code] of [
    ["Muéstrame la foto de BT454.", "BT454."],
    ["¿Envíame la imagen de O938-NEGRO/BLANCO?", "O938-NEGRO/BLANCO"],
    ["Quiero ver una foto del Kaperh 220", "Kaperh 220"],
    ["Mándame una fotografía de BT201", "BT201"],
    ["Envíame las imágenes de N1434", "N1434"],
  ]) {
    assert.deepEqual(gallerySelection(message), [code], message);
  }
  assert.deepEqual(gallerySelection("Muéstrame una foto de LANYARD", true), ["LANYARD"]);
  assert.equal(gallerySelection("Muéstrame la foto de BT454. y el precio"), undefined);
});

test("La selección estructurada admite SKU sin dígitos y no los escribe en el mensaje", () => {
  assert.equal(validGalleryCodes(["BT454.", "BT454", "Kaperh 220", "O938-NEGRO/BLANCO", "LANYARD"]), true);
  assert.equal(validGalleryCodes(["bt454.", "BT454."]), false);
  assert.equal(validGalleryCodes(["N2/../foto"]), false);
  assert.equal(gallerySelectionLabel(1), "Quiero ver la foto del modelo seleccionado.");
  assert.equal(gallerySelectionLabel(3), "Quiero ver las fotos de los 3 modelos seleccionados.");
});

test("Robots inteligentes abre fichas sin el listado y conserva consultas explícitas",()=>{
  for (const message of ["Robots inteligentes","Quiero ver la categoría robots inteligentes","Fotos de robots inteligentes"]) {
    assert.equal(webBrowseFilter(message),"robot inteligente");
  }
  assert.equal(matchesFilter({name:"SQ Mini robot inteligente Looi"},"robot inteligente"),true);
  assert.equal(matchesFilter({name:"Cargador para robot inteligente"},"robot inteligente"),false);
  const list="1. Robot (N2447) · S/ 40.00\n2. Robot (N2452) · S/ 60.00";
  assert.equal(galleryIntro("Robots inteligentes",list,["N2447","N2452"]),true);
  assert.equal(galleryIntro("Robots inteligentes",list,[]),false);
  for(const q of ["Precio de robots inteligentes","Compara N2447 y N2452","¿Tiene stock?", "Cómo pagar mi pedido"])
    assert.equal(galleryIntro(q,list,["N2447","N2452"]),false);
  for(const note of ["Confirma tu pedido","No hay stock","Envío a Lima","Pago por confirmar","Habla con un asesor"])
    assert.equal(galleryIntro("Robots inteligentes",list+"\n"+note,["N2447","N2452"]),false);
});
