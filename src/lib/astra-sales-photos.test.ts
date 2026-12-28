import { test } from "node:test";
import { kidsCameraFollowup } from "./astra-direct-sales";
import { galleryCaptions } from "./astra-product-delivery";
import { planCart } from "./astra-chat-cart";
import { prisma } from "./prisma";
import assert from "node:assert/strict";
import sharp from "sharp";
import { relatedModelCodes } from "./astra-sales-photos";
import { jblSpeakers, matchesFilter, savedGalleryFilter, webBrowseFilter } from "./astra-catalog-search";
import { parseGalleryScope } from "./astra-catalog-search";
import { matchesGalleryScope, resolveGalleryScope } from "./web-gallery-scope";

test("Una categoría, una marca y su intersección se conservan como búsquedas distintas",()=>{
  const rows=[{name:"Audífono inalámbrico",brand:"Zeta Max",category:"Audífonos"},
    {name:"Audífono Sony",category:"Audífonos"}, {name:"Funda para audífono Sony",category:"Accesorios para audio"},
    {name:"Accesorio de la marca Zeta Max",category:"Accesorios para audio"}];
  const hits=(query:string)=>{
    const value=resolveGalleryScope(query,rows,new Set(["sony"]));
    const scope=parseGalleryScope(value);
    assert.ok(scope);
    assert.equal(savedGalleryFilter({galleryFilter:value}),value);
    return rows.filter(p=>matchesGalleryScope(p,scope)).map(p=>p.name);
  };
  assert.equal(hits("audífonos").length,2);
  assert.deepEqual(hits("audífonos Sony"),["Audífono Sony"]);
  assert.deepEqual(hits("Sony audífonos"),hits("audífonos Sony"));
  assert.deepEqual(hits("audífonos de marca nueva"),[]);
  assert.equal(hits("accesorios para audio Zeta Max").length,1);
  assert.equal(hits("Zeta Max").length,2);
  assert.equal(hits("accesorios para audio").length,2);
  const sony=parseGalleryScope(resolveGalleryScope("audifonos sony",rows,new Set()))!;
  assert.ok(matchesGalleryScope({name:"AUDIFONO TIPO C SONY IER-EX15C"},sony));
  assert.equal(matchesGalleryScope({name:"AUDIFONO TIPO SONY"},sony),false);
});

test("La galería reconoce atributos en plural sin confundirlos con marcas o accesorios", () => {
  const rows = [
    {name:"Parlante grande", brand:"Sony"}, {name:"Parlante pequeño portátil", brand:"JBL"},
    {name:"Parlante inalámbrico"}, {name:"Funda para parlante grande"},
    {name:"Parlante para eventos grandes"}, {name:"Parlante grande", stock:0}, {name:"Televisor grande"},
    {name:"Parlante con micrófono inalámbrico"},
  ];
  const hits = (subject:string, brands:string[] = []) => {
    const value = resolveGalleryScope(subject, rows, new Set(brands));
    const scope = parseGalleryScope(savedGalleryFilter({galleryFilter:value}));
    assert.ok(scope);
    return rows.filter(p => matchesGalleryScope(p,scope));
  };
  assert.deepEqual(hits("parlantes grandes"), [rows[0]]);
  assert.deepEqual(hits("parlantes pequenos"), [rows[1]]);
  assert.deepEqual(hits("parlantes portátiles"), [rows[1]]);
  assert.deepEqual(hits("parlantes inalambricos"), [rows[2]]);
  assert.deepEqual(hits("parlantes marca grandes"), []);
  assert.deepEqual(hits("parlantes grandes", ["grandes"]), []);
  assert.deepEqual(hits("parlantes Sony"), [rows[0]]);
  assert.equal(parseGalleryScope("atributo|parlante|sony"), undefined);
});

test("La galería JBL conserva la marca y la familia de productos", () => {
  for (const request of ["parlantes JBL", "¿Tienes parlantes de marca JBL?", "catálogo de parlantes JBL"])
    assert.equal(webBrowseFilter(request), jblSpeakers);
  assert.equal(webBrowseFilter("parlantes"), "parlante");
  assert.equal(savedGalleryFilter({ galleryFilter: jblSpeakers }), jblSpeakers);
  assert.equal(savedGalleryFilter({ galleryFilter: "cualquier texto" }), undefined);
  assert.ok(matchesFilter({name:"JBL PartyBox Encore Essential 2"}, jblSpeakers));
  assert.ok(matchesFilter({name:"Parlante Go 5", brand:"JBL"}, jblSpeakers));
  for (const name of ["Audífonos JBL", "Funda para parlante JBL", "Parlante Sony",
    "Parlante compatible con JBL", "Parlante tipo JBL", "Micrófono JBL Easysing PartyBox",
    "Pack de dos micrófonos JBL Partybox Wireless Mic"]) assert.equal(matchesFilter({name}, jblSpeakers), false);
  assert.equal(matchesFilter({name:"Parlante JBL",stock:0}, jblSpeakers), false);
});

test("Más modelos usa la categoría del último producto y prioriza alternativas", () => {
  const row = (code:string, name:string, category:string) => ({
    code, name, category:"Importados", categoryRef:{name:category},
  });
  const rows = [row("TEST11","Modelo uno","Climatización"), row("TEST12","Modelo dos","Climatizacion"),
    row("TEST13","Modelo tres","Audio")];
  assert.deepEqual(relatedModelCodes("TEST11", rows), ["TEST12","TEST11"]);
  assert.deepEqual(relatedModelCodes("TEST13", rows), ["TEST13"]);
  assert.deepEqual(relatedModelCodes("DESCONOCIDO", rows), []);
});

test("Aclara cómo pedir directamente por chat y conserva la selección sin crear un pedido",async()=>{
  for(const channel of ["MESSENGER","WHATSAPP"] as const) {
    const answer=await planCart(prisma,channel,"Tienes catálogo? Se puede hacer pedido? Por este mwdio?","P-1234567890");
    assert.equal(answer?.kind,"notice");
    assert.match(answer?.text??"",/aquí mismo.*\n.*tiendavirtualsuper.com\/catalogo\n.*unidades/);
    const next=await planCart(prisma,channel,"Puedo comprar por aquí?","P-1234567890",{choices:["O843"]});
    assert.deepEqual(next?.cart.choices,["O843"]);
    assert.match(next?.text??"",/unidades de O843/);
    assert.equal(await planCart(prisma,channel,"Ya pagué por este medio","P-1234567890"),undefined);
  }
});

test("Messenger conserva la pregunta final con la última imagen de la galería",()=>{
  const body="Opciones disponibles\nTablet azul (O843) a S/ 419.00.\nTablet rosa (O1150-PINK) a S/ 319.00.\n¿Cuál te interesa?";
  const captions=galleryCaptions(body,["O843","O1150-PINK"]);
  assert.equal(captions?.length,2);
  assert.equal(captions?.join("\n"),body);
  assert.ok(captions?.[1].startsWith("Tablet rosa"));
  assert.equal(galleryCaptions(body,["O1150-PINK","O843"]),undefined);
  assert.equal(galleryCaptions(body,["O843","N1213"]),undefined);
  assert.equal(galleryCaptions("(O843) o (O1150-PINK)",["O843","O1150-PINK"]),undefined);
});

test("Retoma la cámara infantil en mensajes consecutivos sin arrastrar otro producto",()=>{
  const last="¿Necesitas la cámara con ese mismo diseño o te muestro modelos similares con precio?";
  const batch=["Muestra lo q tiene y con precio","Pero q sea para niños","????"];
  assert.equal(kidsCameraFollowup(last,batch),true);
  assert.equal(kidsCameraFollowup("¿Qué parlante buscas?",batch),false);
  assert.equal(kidsCameraFollowup(last,[...batch,"ya pagué"]),false);
});
import { catalogPhotoUrls } from "./telegram-product-image";
import { photoCodes, savedProductPhotos, salesPhotoFile, salesPhotos, selectionCards } from "./astra-sales-photos";
import type { Answer } from "./astra-chat-cart";

const a = { code: "V10", url: catalogPhotoUrls("V10", { localImageUrl: "/uploads/products/v10.jpg" })[0] };
test("Cada modelo se envía junto con su precio y foto. Solo la última opción pide elegir",()=>{
  const choices=["O843","N1213","O1150-BLUE"];
  const lines=[
    "1. TABLET TAB 20 WIFI 4+8/64GB BLUE (O843) · S/ 419.00 por unidad. Desde 3 unidades, S/ 389.00 c/u.",
    "2. SOPORTE DE TABLET MY-7671 (N1213) · S/ 27.00 por unidad. Desde 3 unidades, S/ 22.00 c/u.",
    "3. TABLET BLACKVIEW LINK MINI KIDS 3GB+32GB BLUE (O1150-BLUE) · S/ 319.00 por unidad. Desde 3 unidades, S/ 289.00 c/u.",
  ];
  const answer:Answer={kind:"select",cart:{choices},text:["¿Cuál prefieres?",...lines,"Responde con el número de opción."].join("\n")};
  const photos=choices.map(code=>({code,url:code+".jpg"}));
  const cards=selectionCards(answer,[...photos].reverse());
  assert.deepEqual(cards.map(c=>c.photo),photos);
  assert.deepEqual(cards.map(c=>c.text),[lines[0],lines[1],lines[2]+"\n¿Cuál prefieres? Responde con el número de opción."]);
  const partial=selectionCards(answer,[photos[2],photos[0]]);
  assert.equal(partial[1].photo,undefined);
  assert.equal(partial[1].text,lines[1]);
  assert.equal(partial[2].photo?.code,"O1150-BLUE");
  assert.deepEqual(selectionCards(answer,[]),[]);
  assert.deepEqual(selectionCards({...answer,kind:"pay"},photos),[]);
});
const b = {
  code: "V10-AZUL",
  url: catalogPhotoUrls("V10-AZUL", { localImageUrl: "/uploads/products/v10blue.jpg" })[0],
};
const offer: Answer = {
  kind: "select",
  text: "1. Ventilador (V10-AZUL) · S/ 44.00",
  cart: { choices: ["V10", "V10-AZUL"] },
};

test("Solo fotos citadas. Nunca se trata el QR, un mensaje de pago o un comprobante como producto", async () => {
  assert.deepEqual(photoCodes(offer), ["V10-AZUL"]);
  for (const kind of ["notice", "pay", "carton", "stop"] as const)
    assert.deepEqual(photoCodes({ ...offer, kind }), []);
  for (const raw of ["sin fotos", "solo texto", "no me mandes imágenes"])
    assert.deepEqual(await salesPhotos(offer, raw, {}), []);
  assert.deepEqual(await salesPhotos(offer, "el segundo", { noPhotos: true }), []);
  assert.deepEqual(savedProductPhotos([{ ...a, url: b.url }]), []);
  assert.deepEqual(savedProductPhotos([{ ...b, url: "https://invalid.example/file.jpg" }]), []);
  assert.deepEqual(savedProductPhotos([{ ...b, url: "/uploads/documents/payment.jpg" }]), []);
});

test("Una foto conserva el archivo del catálogo y la comparación numera los modelos por código en orden", async () => {
  const reads: string[] = [];
  const read = async (code: string, url: string) => {
    assert.equal(url, code === a.code ? a.url : b.url);
    reads.push(code);
    const pixels = await sharp({
      create: { width: 32, height: 32, channels: 3, background: code === a.code ? "red" : "blue" },
    })
      .jpeg()
      .toBuffer();
    return new File([new Uint8Array(pixels)], code + ".jpg", { type: "image/jpeg" });
  };
  const single = await salesPhotoFile([a], read);
  assert.equal(single.name, "V10.jpg");
  const pair = await salesPhotoFile([b, a], read);
  const pixels = await sharp(Buffer.from(await pair.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(pixels.info.width, 1400);
  const left = (300 * 1400 + 300) * 3;
  assert.ok(pixels.data[left + 2] > 230 && pixels.data[left + 700 * 3] > 230);
  await assert.rejects(salesPhotoFile([{ ...b, url: a.url }], read));
  assert.deepEqual(reads, [a.code, b.code, a.code]);
});

test("La etiqueta y la galería conservan el código exacto del ERP aunque tenga espacios o barras", () => {
  for (const code of [
    "N1262 - SQ",
    "(CE103-BLUE)",
    "O40)",
    "Kaperh 220",
    "(CB-S1C)CB190",
    "O526- WHITE",
    "O938-GRIS/BLANCO",
    "48/12/20TY99",
    "N1177}",
  ]) {
    const ref = { code, url: catalogPhotoUrls(code, { localImageUrl: "/uploads/products/ficha.webp" })[0] };
    assert.deepEqual(photoCodes({ kind: "ask", text: "Modelo (" + code + ")", cart: { choices: [code] } }), [
      code,
    ]);
    assert.deepEqual(savedProductPhotos([ref]), [ref]);
    assert.deepEqual(savedProductPhotos([{ ...ref, code: code + "1" }]), []);
  }
  for (const code of ["N1/../file", "N1</text>", "N2&texto", "N3\n", "N4//x", "(x)@x", ""]) {
    assert.deepEqual(photoCodes({ kind: "ask", text: "(" + code + ")", cart: { choices: [code] } }), []);
  }
});
