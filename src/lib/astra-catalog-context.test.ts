import assert from "node:assert/strict";
import test from "node:test";
import { companionRequest, companionAnswer, companionPriceSubject } from "./astra-catalog-context";
import { selectionCards } from "./astra-sales-photos";
import { interpretCategory } from "./astra-catalog-retrieval";
import { defaults, initialTraining } from "./astra-policy";
import { planCart } from "./astra-chat-cart";
import { catalogDraft, salesChannelMessage, salesChannelUrl } from "./web-assistant-shortcuts";
import { briefInquiry, briefOptions, briefText } from "./astra-brief-offer";
import { normalizeRequest } from "./astra-sales-context";
import { messengerProductCode, messengerFollowup, messengerPhotoCode } from "./astra-direct-sales";
import { isAdultAssistantProduct } from "./shop-assistant";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

const robot = (code: string, model: string, sellable = true) => ({
  code, name: "(" + code + ") SQ MINI ROBOT INTELIGENTE " + model, sellable,
  card: { code, name: model, stockUnits: sellable ? 3 : 0, unitPrice: sellable ? "S/ 210.00" : "S/ 901.00" } as ShopAssistantProductCard,
});
const inventory = async () => [robot("A01", "Loona"), robot("A02", "EMO1"), robot("A03", "Eilik", false)];

test("Messenger reconoce consultas de compra, envíos y códigos públicos y conserva un borrador editable",async()=>{
  const cases=[
    ["Buenas noches catalogo","Ver catálogo"],
    ["¿Qué productos ofrecen en su catálogo?","Ver catálogo"],
    ["¿Tienen envío a todo Perú?","¿Hacen envíos a provincia?"],
    ["¿Cuál es el proceso de compra?","Quisiera hacer un pedido"],
    ["Quisiera hacer un pedido","Quisiera hacer un pedido"],
    ["Precio del robot Eilik","Precio del robot Eilik"],
  ];
  for(const [raw,expected] of cases){
    const text=salesChannelMessage(true,raw);
    assert.equal(catalogDraft(new URL(text.split("\n").at(-1)!).hash),expected);
  }
  assert.match(salesChannelMessage(true,"Asen envíos a otro país"),/consultar la cobertura/);
  assert.ok(messengerFollowup("Hola, precio pf"));
  assert.ok(!messengerFollowup("precio de otra tablet"));
  const lookup=async(code:string)=>({name:"Robot",code,category:null,brand:null});
  const code=await messengerProductCode("Precio de N2447",lookup);
  assert.equal(catalogDraft(new URL(salesChannelMessage(true,"",code).split("\n").at(-1)!).hash),"Precio de N2447");
  for(const raw of ["987654321","P001","Ya pagué N2447","N2447 o N2452"])
    assert.equal(await messengerProductCode(raw,lookup),undefined);
  assert.equal(await messengerProductCode("N2447",async()=>null),undefined);
  assert.equal(catalogDraft("#consulta=sku-N2447&extra"),undefined);
});

test("Messenger vincula la foto al precio solo si el adjunto, el turno y la ficha siguen coincidiendo",async()=>{
  const createdAt=new Date();
  const photo={channel:"MESSENGER",conversationId:"chat",messageId:"foto",receivedAt:createdAt,
    text:"",files:[{kind:"IMAGE" as const,attachmentId:"archivo"}]} as const;
  const input={...photo,files:[...photo.files]};
  const turns:import("./whatsapp-draft").Turn[]=[
    {id:"pregunta",direction:"INBOUND",senderType:"CUSTOMER",messageType:"TEXT",content:"Hola, precio pf",status:null,createdAt},
    {id:"foto",direction:"INBOUND",senderType:"CUSTOMER",messageType:"IMAGE",content:"",status:null,createdAt,media:{kind:"image",id:"archivo"}},
  ];
  const exact=async()=>({attachmentId:"archivo",code:"N2447"});
  const verify=async(code:string)=>code==="N2447"?code:undefined;
  assert.equal(await messengerPhotoCode(turns,"pregunta",input,async source=>{
    assert.equal(source[0].id,"foto");return exact();
  },verify),"N2447");
  assert.equal(await messengerPhotoCode(turns,"otra",input,exact,verify),undefined);
  assert.equal(await messengerPhotoCode(turns,"pregunta",input,async()=>({attachmentId:"otra",code:"N2447"}),verify),undefined);
  assert.equal(await messengerPhotoCode(turns,"pregunta",input,exact,async()=>undefined),undefined);
  assert.equal(await messengerPhotoCode(turns,"pregunta",{...input,files:[...input.files,...input.files]},exact,verify),undefined);
  assert.equal(await messengerPhotoCode(turns,"pregunta",input,async()=>undefined,verify),undefined);
});

test("El color solo filtra las opciones de la cotización y se excluyen fichas íntimas",async()=>{
  for(const name of ["MINI VIBRADOR UNISEX","Bienestar íntimo","Juguete sexual"])
    assert.ok(isAdultAssistantProduct({name,category:null,brand:null}));
  const rows=["BLUE","PINK"].map(color=>({name:"Tablet "+color,code:"QA-"+color,unitPrice:190,
    stockUnits:3,wholesaleMinQty:3,wholesalePrice:180}));
  const tx={product:{findMany:async()=>rows}} as unknown as Parameters<typeof planCart>[0];
  const cart={choices:rows.map(row=>row.code)};
  const pink=await planCart(tx,"WEB","Es uno rosa","P001",cart,[],defaults);
  assert.deepEqual(pink?.cart.choices,["QA-PINK"]);
  assert.equal(pink?.cart.webOrder,undefined);
  const blue=await planCart(tx,"WEB","O.asul","P001",cart,[],defaults);
  assert.deepEqual(blue?.cart.choices,["QA-BLUE"]);
  const missing=await planCart(tx,"WEB","en verde","P001",cart,[],defaults);
  assert.deepEqual(missing?.cart.choices,cart.choices);
  assert.match(missing!.text,/No tengo confirmado/);
});

test("Messenger lleva al chat web una consulta editable con categoría y presupuesto, nunca datos libres",()=>{
  const message=salesChannelMessage(false,"Buenas quería saber catálogo tablet que no me cueste mucho algo de 200 soless");
  const link=new URL(message.split("\n").at(-1)!);
  assert.equal(link.pathname,"/asistente");
  const draft=catalogDraft(link.hash);
  assert.equal(draft,"Catálogo de tablet hasta 200 soles");
  assert.deepEqual(briefInquiry(normalizeRequest(draft!)),{query:"tablet",cheap:false,catalog:true,max:200});
  const result=briefOptions(briefInquiry(normalizeRequest(draft!))!,[],3)!;
  const response=briefText(result.offer,[],defaults)!;
  assert.match(response,/tablet hasta S\/ 200/);
  assert.equal(response.match(/\?/g)?.length,1);
  for(const [input,expected] of [["Envíame catálogo","Ver catálogo"],["Q cuesta los parlantes","Catálogo de parlante"],
      ["Hacen envios a prinvia","¿Hacen envíos a provincia?"],["Precio del Emo Go Home","Precio del EMO Go Home"],
      ["Mañana van a atender","Horario de atención"],["está abierto ahora?","Horario de atención"],["Bombox 4","Precio de parlante Boombox 4"]]){
    const url=new URL(salesChannelMessage(true,input).split("\n").at(-1)!);
    assert.equal(catalogDraft(url.hash),expected);
  }
  for(const input of ["catálogo de tablet 999999999","catalogo de tablet de 19.99 soles","catálogo de tablet sin cargador","ya pagué","ver catálogo de marca desconocida"])
    assert.ok(salesChannelMessage(false,input).endsWith(salesChannelUrl));
  for(const hash of ["#consulta=pago","#consulta=tablet-123456","#consulta=tablet-200&otro","#consulta=tablet%20"])
    assert.equal(catalogDraft(hash),undefined);
});

test("Me indica el precio no es una búsqueda de la palabra indica en las fichas",async()=>{
  const tx={} as Parameters<typeof planCart>[0];
  for (const q of ["Me indica el precio", "Me indicas el precio por favor", "¿Me podría indicar cuánto cuesta?", "Me pasas los precios"])
    assert.equal((await planCart(tx,"WEB",q,"P001",{},[],defaults))?.kind,"ask");
  const rows=await inventory();
  for(const q of ["El emo go home","Del EMO GO HOME","Me indica el precio del robot EMO Go Home"]) {
    assert.deepEqual(companionRequest(q)?.names,["EMO Go Home"]);
    const result=await companionAnswer(q,defaults,async()=>rows);
    assert.match(result!.facts.text,/No tengo stock confirmado de EMO Go Home/);
  }
  const exact=await companionAnswer("EMO Go Home",defaults,async()=>[...rows,robot("A04","EMO Go Home")]);
  assert.deepEqual(exact?.facts.products?.map(p=>p.code),["A04"]);
});

test("Cotización directa en los tres canales conserva opciones y diferencia agotado, disponible y desconocido", async () => {
  for (const channel of ["WEB","WHATSAPP","MESSENGER"] as const) {
    const rows=(await inventory()).map(r=>({code:r.code,name:r.name,unitPrice:210,stockUnits:r.card.stockUnits,
      wholesalePrice:190,wholesaleMinQty:3,category:"Robots de compañía"}));
    const tx={product:{findMany:async()=>rows}} as unknown as Parameters<typeof planCart>[0];
    const ask=(s:string)=>planCart(tx,channel,s,"P001",{},[],defaults);
    const options=await ask("Robot mascota con IA");
    assert.deepEqual(options?.cart.choices,["A01","A02"]);
    const photos=[{code:"A02",url:"dos.jpg"},{code:"A01",url:"uno.jpg"}];
    const cards=selectionCards(options!,photos);
    assert.deepEqual(cards.map(c=>c.photo?.url),["uno.jpg","dos.jpg"]);
    assert.match(cards[0].text,/función de IA.*\n1\./);
    assert.doesNotMatch(cards[1].text,/función de IA/);
    assert.equal(companionPriceSubject("Quiero precios",[{role:"user",text:"Robot mascota con IA"},
      {role:"assistant",text:options!.text}]),"Robot mascota con IA");
    assert.equal(companionPriceSubject("Quiero precios",[{role:"user",text:"Robot mascota con IA"},
      {role:"assistant",text:"Tablet a S/ 200"}]),undefined);
    rows[0].unitPrice=245;
    const refreshed=await planCart(tx,channel,"Quiero precios","P001",options?.cart,[],defaults);
    assert.deepEqual(refreshed?.cart.choices,["A01","A02"]);
    assert.match(refreshed!.text,/245\.00/);
    const soldOut=await ask("robot Eilik");
    assert.match(soldOut!.text,/Eilik está agotado/);
    assert.match(selectionCards(soldOut!,photos)[0].text,/Eilik está agotado/);
    const consult={...defaults,training:{...initialTraining,options:["stock" as const]}};
    const first=await planCart(tx,channel,"robot Eilik","P001",{},[],consult);
    assert.match(first!.text,/Quieres ver modelos similares/);
    assert.equal(first?.cart.choices,undefined);
    const proposal=await companionAnswer("robot Eilik",consult,inventory);
    assert.deepEqual(proposal?.facts.products,[]);
    rows[2].stockUnits=3;
    assert.deepEqual((await ask("robot Eilik"))?.cart.choices,["A03"]);
    rows.pop();
    const unknown=await ask("robot Eilik");
    assert.match(unknown!.text,/No tengo stock confirmado de Eilik/);
    assert.deepEqual(unknown?.cart.choices,["A01","A02"]);
  }
});

test("Web inicia una cotización por código exacto sin confundir el número de pedido con un producto", async () => {
  const row={name:"Masajeador cervical",code:"N2564",stockUnits:2,unitPrice:77,wholesaleMinQty:3,wholesalePrice:67};
  const tx={product:{findFirst:async()=>row}} as unknown as Parameters<typeof planCart>[0];
  const reply=await planCart(tx,"WEB","n2564","P001",{},[],defaults);
  assert.deepEqual(reply?.cart.choices,["N2564"]);
  assert.equal(reply?.cart.webOrder,undefined);
  assert.match(reply!.text,/77\.00.*Quedan 2/);
  assert.doesNotMatch(reply!.text,/67\.00/);
  for (const text of ["P001","N2565"]) assert.equal(await planCart(tx,"WEB",text,"P001",{},[],defaults),undefined);
});

test("popular names find the companion family without confusing a vacuum or pet feeder", async () => {
  for (const input of ["robots mascotas", "¿Qué robot mascota tienen?", "mascotas robóticas", "robot de compañía"]) {
    const result = await companionAnswer(input, defaults, inventory);
    assert.deepEqual(result?.facts.products?.map(p => p.code), ["A01", "A02"]);
    assert.match(result!.facts.text, /Loona/);
  }
  for (const input of ["robot aspiradora", "dispensador para mascota", "mascota inteligente", "no quiero el robot mascota", "robot de cocina"]) {
    assert.equal(companionRequest(input), null);
  }
  assert.equal(await companionAnswer("robot mascota", { ...defaults, interpretNames: false }, inventory), null);
});

test("Eilik is a specific model, not another robot. Re-read availability before quoting it", async () => {
  for (const input of ["Eilik", "¿cuánto cuesta el robot elik?", "Eilik o EMO"]) {
    const result = await companionAnswer(input, defaults, inventory);
    assert.match(result!.facts.text, /Eilik está agotado/);
    assert.doesNotMatch(result!.facts.text, /901/);
    assert.match(result!.facts.text, /EMO1/);
    assert.ok(!result?.facts.products?.some(p => p.code === "A03"));
  }
  const item = await companionAnswer("precio Eilik", defaults, async () => [robot("A01", "Loona"), robot("A03", "Eilik")]);
  const unknown = await companionAnswer("robot Eilik", defaults, async () => [robot("A01", "Loona")]);
  assert.match(unknown!.facts.text, /No tengo stock confirmado de Eilik/);
  assert.doesNotMatch(unknown!.facts.text, /agotado/);
  assert.equal(item?.facts.contextProductCode, "A03");
  assert.match(item!.facts.text, /3 unidades/);
  assert.doesNotMatch(item!.facts.text, /Loona/);
});

test("category reasoning can only suggest an existing high-confidence category", async () => {
  for (const [category, confidence, expected] of [[0, .95, "Robots de compañía"], [1, .98, null], [0, .49, null], [-1, 1, null]] as const) {
    const result = await interpretCategory("compañero de escritorio", ["Robots de compañía"], async (_, opts) => {
      const body = JSON.parse(String(opts?.body));
      assert.equal(body.store, false);
      assert.equal(body.reasoning.effort, "medium");
      return Response.json({ status: "completed", output_text: JSON.stringify({ category, confidence, intent: "family", terms: [] }) });
    });
    assert.equal(result?.category ?? null, expected);
  }
});
