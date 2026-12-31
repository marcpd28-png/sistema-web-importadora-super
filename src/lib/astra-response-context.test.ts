import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import { technicalReply } from "./astra-negotiation";
import { replyInContext } from "./astra-quote-context";
import { planCart } from "./astra-chat-cart";
import { whatsappCards, whatsappDelivery } from "./astra-whatsapp-delivery";
import { galleryIntro } from "./web-catalog";
import type { Thread } from "./astra-sales-provider";

test("WhatsApp adjunta únicamente imágenes al buscar y conserva el texto de la cotización", () => {
  const photos = [{code:"O1009", url:"ficha"}];
  const body = "Scooter Xiaomi 6 Ultra (O1009) a S/ 3199.00.";
  assert.deepEqual(whatsappCards(body, photos, true), [{text:"", photo:photos[0]}]);
  assert.deepEqual(whatsappCards(body, photos, false), [{text:body, photo:photos[0]}]);
  assert.deepEqual(whatsappCards(body, [], true), [{text:body, photo:undefined}]);
});

test("WhatsApp omite todas las leyendas al compartir modelos del catálogo", () => {
  const photos = [{code:"A01",url:"a"},{code:"B02",url:"b"}];
  const text = "Azul (A01) a S/ 20.00 por unidad.\nRojo (B02) a S/ 30.00 por unidad.\n¿Qué modelo te interesa?";
  const onlyPhotos = galleryIntro("¿Me compartes fotos de mochilas?", text, photos.map(p=>p.code));
  assert.deepEqual(whatsappCards(text, photos, onlyPhotos), photos.map(photo => ({text:"", photo})));
});

test("WhatsApp asocia la pregunta de cantidad al producto aun si se envía sin foto", async () => {
  const since = new Date(Date.now()-60000), at = new Date(Date.now()-8000);
  const target = {id:"producto-2", code:"O802"};
  const question = "¿Cuántas unidades deseas?";
  const state = await whatsappDelivery("chat","msg",at,since,question,[],async()=>true,async()=>{},{
    read:async()=>({lastId:"msg",enabled:true,hadAgent:false,incoming:[{messageId:"msg"}]} as Thread),
    controls:async()=>["WHATSAPP","WHATSAPP_VENTAS"].map(channel=>({channel,enabledFrom:since})),
    blocked:async()=>false,
    store:async()=>assert.fail("No hay galería que guardar"),
    upload:async()=>assert.fail("No se pidió una imagen"),
    send:async(thread,text)=>{
      assert.deepEqual(thread.quantityFor,target);
      assert.equal(text,question);
      return "enviado";
    },
  },false,target);
  assert.equal(state,"accepted");
});

test("WhatsApp detiene las fotos si una asesora interviene o cambia el turno",async ()=>{
  const since=new Date(Date.now()-60000), at=new Date(Date.now()-8000);
  let stored=0;
  for(const scenario of ["agent","changed","interrupt","success","unknown"]) {
    let sends=0, reserved=false;
    const state=await whatsappDelivery("chat","msg",at,since,"1. (A01) S/ 25\n2. (B02) S/ 30",
      [{code:"A01",url:"a"},{code:"B02",url:"b"}],async()=>true,async()=>{reserved=true},{
        read:async()=>({lastId:scenario==="changed"?"new":sends?"one":"msg",previousId:"one",previousBot:true,
          enabled:true,canNotify:true,hadAgent:scenario==="agent" || (scenario==="interrupt" && sends>0),
          incoming:sends?[]:[{messageId:"msg"}]} as Thread),
        controls:async()=>["WHATSAPP","WHATSAPP_VENTAS"].map(channel=>({channel,enabledFrom:since})),
        blocked:async()=>false,store:async()=>{stored++;return {count:1}},
        upload:async()=>({wa:"test"}),
        send:async thread=>{assert.ok(reserved);if(sends)assert.ok(thread.previousOptionKey);sends++;
          return scenario==="unknown"?undefined:sends===1?"one":"two";}
      });
    assert.equal(sends,scenario==="success"?2:scenario==="interrupt"||scenario==="unknown"?1:0);
    assert.equal(state,scenario==="success"?"accepted":scenario==="interrupt"?"partial":scenario==="unknown"?"unknown":"review");
  }
  assert.equal(stored,1);
});

test("La batería suelta conserva potencia y equipo sin confirmar compatibilidad",async()=>{
  for (const channel of ["WHATSAPP","MESSENGER"] as const) {
    const ask=async (text:string,cart:import("./astra-chat-cart").Cart)=>
      (await technicalReply(prisma,channel,"P-1234567890","",[text],cart))!;
    const a=await ask("batería de litio de 3000",{technicalChoice:"wattage"});
    const b=await ask("3000w",a.cart);
    const c=await ask("batería suelta",b.cart);
    const d=await ask("quiero usa refrigeradora congeladora televisor licuadora focos",c.cart);
    assert.match(d.text,/inversor/);
    assert.equal(d.cart.batteryForm,"loose");
    assert.equal(d.cart.batteryValue,3000);
    assert.equal(d.cart.batteryUnit,"W");
    assert.equal(d.cart.webOrder,undefined);
  }
});
test("Respuestas breves distinguen presupuesto, opción y cantidad",async()=>{
  assert.equal(replyInContext("¿Qué presupuesto tienes para buscar otra opción?",["800"],1),"presupuesto 800");
  assert.equal(replyInContext("¿Cuántas unidades?",["800"],1),undefined);
  assert.equal(replyInContext("",["la segunda","3 unidades"],3),"la segunda 3 unidades");
  assert.equal(replyInContext("",["ese","2 unidades"],1),"2 unidades");
  assert.equal(replyInContext("",["el anterior"],2,true),"opcion 1");
  for (const text of ["ya pagué","el otro","3","no quiero","el anterior","ese 1.5 unidades"])
    assert.equal(replyInContext("",[text],3),undefined);
  const answer=await planCart(prisma,"WHATSAPP","el otro","P-1234567890",{choices:["AB1","CD2"]});
  assert.match(answer!.text,/1. AB1 .*2. CD2/);
  assert.equal(answer!.cart.webOrder,undefined);
});
test("WhatsApp separa las fotos y rechaza un orden ambiguo",()=>{
  const photos=[{code:"A01",url:"a"},{code:"B02",url:"b"}];
  const text="Opciones\n1. Azul (A01) S/ 20\n2. Rojo (B02) S/ 30\n¿Cuál prefieres?";
  const cards=whatsappCards(text,photos)!;
  assert.equal(cards.length,2);
  assert.equal(cards[1].photo?.code,"B02");
  assert.doesNotMatch(cards[0].text,/B02/);
  assert.equal(whatsappCards(text,photos.reverse()),undefined);
});
