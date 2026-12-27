import { webQuoteRequest } from "./web-quote-request";
import { webPhotoQuestion } from "./web-photo-price";
import { quoteSubject, modelClarification, bulkHeadset, splitStockQuery } from "./astra-sales-context";
import {currentBatch,missingReference} from "./astra-dispatch";
import {defaults,type Evidence} from "./astra-policy";
import {inquiryDigest} from "./astra-sales-context";
import type {Turn} from "./whatsapp-draft";
import test from "node:test";
import assert from "node:assert/strict";
import { assess, deliveryStage, waitForReply, type QualityTurn } from "./astra-quality";
import { clarification } from "./astra-inquiry-routing";
const catalog = new Set(["N2564", "N1434"]);
const now = +new Date();
test("El monitor detecta una cotización de otra familia después de precisar el color",()=>{
  const turns:QualityTurn[]=["Eilik","Robots disponibles a S/ 150","Es uno rosa","Teclado pink a S/ 49"].map((content,i)=>({
    id:String(i),role:i%2?"bot":"customer",content,createdAt:new Date(now-60000+i*10000),
  }));
  assert.match(JSON.stringify(assess(turns,"2",catalog,now,false)),/product/);
  turns[3].content="Robot rosa a S/ 150";
  assert.equal(assess(turns,"2",catalog,now,false),null);
  turns[3].content="Robot y mini vibrador a S/ 49";
  assert.match(JSON.stringify(assess(turns,"2",catalog,now,false)),/íntimo/);
});
test("Detecta un modelo ignorado y una familia equivocada tras una foto y un pedido de precio",()=>{
  const turns:QualityTurn[]=["Del EMO GO HOME","¿Buscas un producto, quieres cotizar o necesitas ayuda con el envío?",
    "Foto de producto","Esta en su página de tiktok","Me indica el precio","Proyector HY700 a S/ 700"].map((content,i)=>({
    id:String(i),role:i===1||i===5?"bot":"customer",content,createdAt:new Date(now-300000+i*60000),
  }));
  assert.match(JSON.stringify(assess(turns,"0",catalog,now,false)),/context/);
  assert.match(JSON.stringify(assess(turns,"4",catalog,now,false)),/product/);
  turns[3].content="Mejor un proyector";
  assert.equal(assess(turns,"4",catalog,now,false),null);
});
test("Detecta el reinicio tras pedir los precios del producto indicado",()=>{
  const turns:QualityTurn[]=["Robot mascota con IA","Encontré varias opciones","Quiero precios",
    "¿Buscas un producto, quieres cotizar o necesitas ayuda con el envío?"].map((content,i)=>({
    id:String(i),role:i%2?"bot":"customer",content,createdAt:new Date(now-45000+i*7000),
  }));
  assert.match(JSON.stringify(assess(turns,"2",catalog,now,false)),/context/);
  turns[3].content="EMO1 a S/ 200";
  assert.doesNotMatch(JSON.stringify(assess(turns,"2",catalog,now,false)),/context/);
  assert.match(deliveryStage("ready","unknown"),/incierta/);
  assert.match(deliveryStage("manual-ready"),/privado/);
  assert.match(deliveryStage("ready","review"),/detuvo/);
  assert.match(deliveryStage("ready","sent"),/Comprueba la recepción/);
  assert.match(deliveryStage(undefined,undefined,"accepted"),/Respuesta comercial registrada/);
  assert.match(deliveryStage("checkout",undefined,"unknown"),/incierto/);
  assert.match(clarification("Precio del ventilador de 180w",{products:[],writer:"",history:0,reason:""},defaults)??"",/180 W/);
});

test("Foto de Web y producto escrito en cualquier orden, sin aceptar comprobantes ni turnos caducados",()=>{
  const at = new Date(now-9000);
  const text:Turn={id:"shop:test:0",content:"Lentes de VR",senderType:"CUSTOMER",direction:"INBOUND",messageType:"TEXT",status:"sent",createdAt:at};
  const id="shop:photo-"+"a".repeat(64)+":0";
  const image:Turn={...text,id,content:"Foto de producto",media:{kind:"image",id}};
  const ev:Evidence={products:[],medium:"image",writer:"Solicitud de aclaración",reason:"Análisis visual no disponible",history:12};
  const run=(turns:Turn[],time=now)=>missingReference({channel:"WEB",conversationId:"prueba",messageId:turns[0].id},
    turns,new Date(0),{...ev,batchDigest:inquiryDigest(turns,defaults.history,ev)},defaults,time);
  assert.match(run([image,text])??"",/realidad virtual/);
  assert.match(run([text,image])??"",/realidad virtual/);
  assert.match(run([{...text,content:"Precio"},image])??"",/etiqueta/);
  assert.match(run([image,{...text,content:"Precio?"}])??"",/etiqueta/);
  assert.equal(run([{...text,content:"Precio"},image,{...text,content:"Ya pagué"}]),undefined);
  const ask={...text,content:"Precio"};
  const quote={...ev,mediaQuote:{attachmentId:id,code:"N1434"}};
  for(const turns of [[ask,image],[image,ask]]){
    const key={channel:"WEB" as const,conversationId:"prueba",messageId:turns[0].id};
    const evidence={...quote,batchDigest:inquiryDigest(turns,defaults.history,quote)};
    assert.equal(currentBatch(key,turns,new Date(0),evidence,defaults.history,now),"precio N1434");
    assert.equal(currentBatch(key,turns,new Date(0),{...evidence,mediaQuote:{attachmentId:"otra",code:"N1434"}},defaults.history,now),undefined);
  }
  assert.equal(run([image,{...text,content:"ya pagué por yape"}]),undefined);
  assert.equal(run([image,text],now+180000),undefined);
  assert.equal(run([image,text,image]),undefined);
  assert.equal(run([image,{...text,content:"quiero una asesora"}]),undefined);
});
function check(
  input: string,
  reply = "",
  prior = "",
  elapsed = waitForReply,
  ordered = false,
  agent = false,
) {
  const turns: QualityTurn[] = [
    {
      id: "a",
      role: "bot",
      content: prior,
      createdAt: new Date(now - elapsed - 60000),
    },
    {
      id: "q",
      role: "customer",
      content: input,
      createdAt: new Date(now - elapsed),
    },
  ];
  if (reply)
    turns.push({
      id: "r",
      role: agent ? "agent" : "bot",
      content: reply,
      createdAt: new Date(now - elapsed + 1000),
    });
  const result = assess(turns, "q", catalog, now, ordered);
  return typeof result === "string" ? result : (result?.category ?? null);
}
test("Recupera consultas reales sin convertir una corrección de modelo en una compra",()=>{
  assert.equal(splitStockQuery(["VENGO DE PARTE DE TIK TOK","TIENEN AUN LOS GAME STICK.??","EN STOCK.?"]),"precio de game stick");
  assert.equal(splitStockQuery(["Ya pagué","Game stick","en stock"]),undefined);
  assert.equal(splitStockQuery(["tienen el scooter nave kids","en stock"]), "precio de scooter navee kids");
  assert.equal(splitStockQuery(["En stock"]),undefined);
  assert.equal(quoteSubject("Quisiera saber el precio de la table"),"precio de tablet");
  assert.equal(quoteSubject("Tiene precios de Tablets"),"precio de tablet");
  assert.equal(quoteSubject("Quiero el producto Evo se quiero solamente un producto"),"precio de ebo se");
  assert.equal(quoteSubject("El producto EBO SE 1 producto"),"precio de ebo se");
  assert.equal(quoteSubject("En su scooter eléctrico nave kids"),"precio de scooter navee kids");
  assert.equal(quoteSubject("Meda el precio de eilik"),"precio de robot eilik");
  assert.equal(quoteSubject("Quería saber cuál era el precio del robot mascota emo con IA"),"precio de robot emo");
  assert.equal(quoteSubject("Ya pagué el Ebo SE"),undefined);
  assert.equal(quoteSubject("no quiero tablet"),undefined);
  assert.equal(quoteSubject("table de mezclas"),undefined);
  assert.match(modelClarification("Precio de los lentes de realidad virtual?")! ,/visor/);
  assert.match(modelClarification("Precio del robot asistente aspirador+trajeados inteligente 3 en 1")!,/robot aspirador/);
  assert.equal(bulkHeadset("Buenas tardes, lo saluda Mario de Empresa\nNecesito una cotización por 18 auriculares P9\nNuestro RUC es 20123456789"),18);
  assert.equal(bulkHeadset("Necesito una cotización por 18 auriculares P9 y 3 tablets"),undefined);
  assert.equal(check("Somos exportadores de productos de iluminación de China. Contamos con precios bajos","","",3600000),null);
  assert.equal(check("Cotización COTW-123 registrada en el ERP","","",3600000),null);
});
test("Solo pide aclaración sobre fotos y publicaciones si la consulta sigue vigente",()=>{
  const key={channel:"MESSENGER",conversationId:"1",messageId:"last"};
  const at=new Date();
  const last:Turn={id:"last",senderType:"CUSTOMER",direction:"INBOUND",messageType:"TEXT",content:"Precio de ello por favor",createdAt:at,status:"sent"};
  const image:Turn={...last,id:"photo",content:"",media:{kind:"image",id:"one"}};
  const ev:Evidence={products:[],medium:"image",writer:"Solicitud de aclaración",reason:"Análisis visual no disponible",history:12};
  const run=(turns:Turn[],e=ev)=>missingReference(key,turns,new Date(0),{...e,batchDigest:inquiryDigest(turns,defaults.history,e)},defaults,+at+8000);
  assert.match(run([last,image])!,/etiqueta/);
  assert.match(run([last,image,{...image,id:"photo2"}])!,/varias fotos/);
  assert.equal(run([{...last,content:"ya pagué"},image]),undefined);
  assert.equal(run([last,{...image,content:"comprobante"}]),undefined);
  assert.equal(run([last,image,{...last,id:"old",content:"ya pague"}]),undefined);
  assert.equal(run([last]),undefined);
  const link={...ev,reason:"Verificación de catálogo",medium:undefined};
  const post={...last,content:"Precio https://vt.tiktok.com/abc123/"};
  const bundle={lines:[],topics:[],notices:[],bulk:false,complete:false,expires:+at+60000};
  assert.match(run([post],{...link,bundle})!,/captura/);
  assert.equal(run([post],{...link,bundle:{...bundle,expires:+at}}),undefined);
  assert.match(run([{...last,content:"Hola, cuál es el precio?\nhttps://vt.tiktok.com/abc123/"}],link)!,/captura/);
  assert.equal(run([{...last,content:"Precio https://example.com/abc123/"}],link),undefined);
});
test("Keeps an explicit code and a single prior quote in context", () => {
  assert.equal(check("sí", "¿Qué producto buscas?", "N2564 S/ 77"), "context");
  assert.equal(
    check("sí", "¿Qué producto buscas?", "N2564 S/ 77 y N1434 S/ 80"),
    null,
  );
  assert.equal(check("ya te dije", "", "¿Qué código?"), "context");
  assert.equal(check("N2564", "¿Qué producto buscas?"), "context");
});
test("Only contrasts quoted catalog codes or recognizable families", () => {
  assert.equal(check("N2564", "N1434 S/ 29"), "product");
  assert.equal(check("N2564", "No hay stock, otra opción N1434 S/ 29"), null);
  assert.equal(check("N2564", "N2564 S/ 30, N1434 S/ 29"), null);
  assert.equal(check("busco parlantes", "Ventilador S/ 20"), "product");
  assert.equal(
    check("busco parlantes", "Ventilador S/ 20", "", waitForReply, false, true),
    null,
  );
  assert.equal(check("No es ese", "", "N2564 S/ 77"), "product");
});
test("Waits for assistance, excludes orders, opt-outs and explicit next steps", () => {
  assert.equal(check("Lo quiero", "", "", waitForReply - 1), "wait");
  assert.equal(check("Precio por mayor"), "inquiry");
  assert.equal(check("¿Hay stock?", "", "", 1800000), "sale");
  assert.equal(check("Precio por cambio de garantía", "", "", 1800000), null);
  assert.equal(check("Lo quiero"), "sale");
  assert.equal(check("Lo quiero", "", "", waitForReply, true), null);
  assert.equal(check("No lo quiero"), null);
  assert.equal(check("Quiero comprar", "Aquí tienes el catálogo"), "sale");
  assert.equal(
    check("Quiero comprar", "Abre el catálogo y confirma tu pedido"),
    null,
  );
  assert.equal(check("Lo quiero", "Hola", "", 0, false, true), null);
  assert.equal(check("Precio", "N2564 S/ 77"), "quote");
  assert.equal(check("Precio", "N2564 S/ 77", "", 3600000), "sale");
  assert.equal(
    check("Precio", "N2564 S/ 77 ¿Cuántos deseas?", "", 3600000),
    null,
  );
});

test("Chat web identifica consultas de dispensadores sin suponer que son fabricadores de hielo",()=>{
  for(const message of ["Dispensadora de hielo","Buenos días precio de la maquina dispensador de hielo",
    "Deseo saber el precio de la dispensadora de hielo"]){
    const request=webQuoteRequest([message]);
    assert.match(request?.clarification??"",/hielo/);
    assert.equal(request?.query,undefined);
  }
  assert.equal(webQuoteRequest(["Precio de máquina para hacer hielo"])?.query,"precio de maquina para hacer hielo");
  for(const message of ["pagué la dispensadora de hielo","asesor dispensador de hielo","dispensador de agua",
    "no quiero el dispensador de hielo","comprobante dispensadora de hielo"])
    assert.equal(webQuoteRequest([message]),undefined);
});

test("La aclaración por fotos respeta el historial, la vigencia y la revisión manual",()=>{
  const latest:Turn={id:"shop:latest:0",content:"¿Tienen los dos productos?",senderType:"CUSTOMER",
    direction:"INBOUND",messageType:"TEXT",status:"sent",createdAt:new Date(now-9000)};
  const photo=(letter:string):Turn=>{
    const id="shop:photo-"+letter.repeat(64)+":0";
    return {...latest,id,content:"Foto de producto",media:{kind:"image",id},createdAt:new Date(now-30000)};
  };
  const turns=[latest,photo("a"),photo("b")];
  const ev:Evidence={products:[],writer:"Respaldo",reason:"Consulta de disponibilidad",history:12,
    batchDigest:inquiryDigest(turns,defaults.history)};
  const check=(edits:Partial<Evidence>={},settings:Partial<typeof defaults>={},time=now,rows=turns)=>
    webPhotoQuestion(rows,new Date(0),{...ev,...edits},{...defaults,...settings},time);
  assert.match(check()?.text??"",/fotos/);
  assert.equal(check({batchDigest:"otro"}),undefined);
  assert.equal(check({medium:"image",writer:"Solicitud de aclaración",reason:"Revisión personal de la operación"}),undefined);
  assert.equal(check({},{enabled:false}),undefined);
  assert.equal(check({},{images:false}),undefined);
  assert.equal(check({},{matchPhoto:false}),undefined);
  assert.equal(check({},{history:1}),undefined);
  assert.equal(check({},{},now+111000),undefined);
  assert.equal(check({},{},now-5000),undefined);
  assert.equal(check({},{},now,[latest,photo("a"),{...photo("b"),status:"deleted"}]),undefined);
  assert.equal(check({},{},now,[...turns,photo("c"),photo("d")]),undefined);
});

import { technicalTopic, productFact, verifiedFact, resolveTechnical } from "./astra-product-facts";
import { useWebTools } from "./astra-web-tools";

const clipRows=["NEGRO","PINK"].map(color=>({code:"O278-"+color,id:color,name:"(O278-"+color+") JBL PARLANTE CLIP 5",
  brand:null,category:"Parlantes",externalCode:null,unitPrice:199,isVisible:true,stockUnits:5}));
const otherSpeaker={...clipRows[0],id:"other",code:"P908",name:"PARLANTE BLUETOOTH CLIP5"};
const water="el jbl clip 5 es resistente al agua ?";
test("Chat Web · una consulta por marca y modelo activa la verificación sin historial",async()=>{
  assert.ok(useWebTools(water,water,[]));
  const rows=[otherSpeaker,...clipRows];
  const hidden={...clipRows[0],code:"O278-AZUL",id:"gone",stockUnits:0};
  const unpublished={...clipRows[0],code:"X880",id:"archive",isVisible:false};
  const nextModel={...clipRows[0],code:"X881",id:"pro",name:"JBL PARLANTE CLIP 5 PRO"};
  const full=[hidden,unpublished,...rows];
  for(const list of [full,[...full,nextModel],[...full,{...hidden,code:"X882",stockUnits:2,name:"PARLANTE CLIP5",brand:"JBL"}]]){
    assert.deepEqual(resolveTechnical(water,[],list).map(p=>p.code),["O278-NEGRO","O278-PINK"]);
    assert.match((await productFact(water,[],list,false))!.text,/IP67/);
    assert.deepEqual(resolveTechnical("¿El X880 es impermeable?",[],list),[]);
  }
  assert.deepEqual(resolveTechnical("¿El JBL Clip 5 Pro es resistente al agua?",[],[...full,nextModel]).map(p=>p.code),["X881"]);
  const spec=await productFact(water,[],rows,false);
  assert.deepEqual(spec?.products.map(p=>p.code),["O278-NEGRO","O278-PINK"]);
  assert.match(spec!.text,/^Sí.*IP67.*\nFuente: https:\/\/www.jbl.com\/CLIP-5.html/);
  assert.match((await productFact("¿Y es impermeable?",["O278-NEGRO"],rows,false))!.text,/IP67/);
  assert.doesNotMatch((await productFact("¿El P908 es impermeable?",[],rows,false))!.text,/IP67/);
  assert.equal(resolveTechnical("¿El JBL Clip 4 es impermeable?",["O278-NEGRO"],rows).length,0);
  assert.equal(resolveTechnical("¿El clip 5 es impermeable?",[],rows).length,0);
});
test("Chat Web · especificaciones por código o nombre y exclusión de operaciones comerciales",()=>{
  for(const q of ["¿Cuántos watts tiene N1009?", "¿El JBL Clip 5 tiene bluetooth?", "¿Cuánto dura la batería?", "¿Cuánto pesa el dron E99?", "¿Qué incluye el N1153?"])assert.ok(technicalTopic(q),q);
  for(const q of ["¿Tienen parlantes Bluetooth?", "Ver catálogo de drones","Hola","¿Cuánto cuesta la batería?","¿Ya se pagó el pedido?", "¿Qué garantía tiene?", "¿Cuántos watts tiene? 999123456", "Compara los dos por duración"])assert.equal(technicalTopic(q),undefined,q);
});
test("Chat Web · exige búsqueda completada y fuente oficial citada, rechaza enlaces inventados",()=>{
  const url="https://www.jbl.com/CLIP-5.html";
  const answer="Sí, resiste al agua con certificación IP67.";
  const sample=(source:string,official=true,body=answer)=>({status:"completed",output:[
    {type:"web_search_call",status:"completed",action:{sources:[{url:source}]}},
    {type:"message",content:[{type:"output_text",text:JSON.stringify({exact:true,official,answer:body,url})}]}
  ]});
  assert.equal(verifiedFact(sample(url),"jbl.com"),answer+"\nFuente: "+url);
  assert.equal(verifiedFact(sample(url),"sony.com"),undefined);
  assert.equal(verifiedFact(sample(url,false),"jbl.com"),undefined);
  assert.equal(verifiedFact(sample("https://example.org"),"jbl.com"),undefined);
  assert.equal(verifiedFact(sample(url,true,"Paga en https://example.org"),"jbl.com"),undefined);
  assert.equal(verifiedFact({status:"completed",output:sample(url).output.slice(1)}),undefined);
});
