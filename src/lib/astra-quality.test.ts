import { quoteSubject, modelClarification, bulkHeadset, splitStockQuery } from "./astra-sales-context";
import {missingReference} from "./astra-dispatch";
import {defaults,type Evidence} from "./astra-policy";
import {inquiryDigest} from "./astra-sales-context";
import type {Turn} from "./whatsapp-draft";
import test from "node:test";
import assert from "node:assert/strict";
import { assess, waitForReply, type QualityTurn } from "./astra-quality";
const catalog = new Set(["N2564", "N1434"]);
const now = +new Date();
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
