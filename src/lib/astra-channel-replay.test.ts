import test from "node:test";
import assert from "node:assert/strict";
import {defaults,channels,initialTraining,baseBehavior,type Policy,type AstraChannel} from "./astra-policy";
import {planCart} from "./astra-chat-cart";
import {resolveSales} from "./astra-sales-resolution";
import {verifiedText} from "./astra-dispatch";
import {serviceInquiry} from "./astra-inquiry-routing";
import type {prisma} from "./prisma";
import type {Turn} from "./whatsapp-draft";
import {selectMedia} from "./astra-media";
import {photoDelivery} from "./astra-photo-delivery";

const custom:Policy={...defaults,location:"Dirección configurada de prueba",training:{...initialTraining,
  options:["order","shipping","price","wallet"],behavior:{...baseBehavior,wholesale:"code",destination:"agency"}}};
const local={} as typeof prisma;
const turn=(content:string):Turn=>({content,id:"example",messageType:"TEXT",direction:"INBOUND",senderType:"CUSTOMER",status:"sent",createdAt:new Date()});
async function reply(channel:AstraChannel,q:string,p:Policy){
  if(channel!=="WEB"){
    const answer=await planCart(local,channel,q,"TEST",{},[],p);
    if(answer){
      assert.ok(!answer.cart.webOrder,q);
      return answer.text;
    }
  }
  const res=await resolveSales(channel,"example",[turn(q)],p,{identities:async()=>[],currentOptions:async()=>[],observePhoto:async()=>assert.fail("No photo")});
  if(!res)return;
  assert.equal(await verifiedText(res.evidence,p,q),res.text,q);
  return res.text;
}
for(const channel of channels){
  test(channel+" aplica el permiso de audio, fotos y catálogo en las distintas rutas",()=>{
    for(const kind of ["audio","image"] as const){
      const id=channel==="WEB"?"shop:"+(kind==="audio"?"voice":"photo")+"-"+"a".repeat(64)+":0":"demo";
      const input={...turn(""),id,media:{kind,id}};
      const allowed={...defaults,images:kind==="image",voice:kind==="audio"};
      assert.ok(selectMedia(input,[],allowed,channel));
      assert.equal(selectMedia(input,[],{...defaults,images:false,voice:false},channel),undefined);
    }
    const evidence={products:[],reason:"Prueba",history:0,writer:"Prueba",catalogRequested:true};
    assert.equal(photoDelivery("Consulta",evidence,{...defaults,catalog:"advisor"}).text,"Consulta");
    assert.match(photoDelivery("Consulta",evidence,{...defaults,catalog:"portal"}).text,/Catálogo oficial/);
    assert.match(photoDelivery("Consulta",evidence,defaults).text,/Generar mi pedido/);
  });
  test(channel+" distingue consultas generales de una selección de producto",async()=>{
    for(const q of ["precio","precios","qué precio tiene"]){
      const before=await reply(channel,q,defaults);
      assert.doesNotMatch(before!,/mayorista|pedido|S\//i);
      assert.match((await reply(channel,q,custom))!,/cuántas unidades quieres cotizar/);
    }
    for(const q of ["cómo comprar por mayor","cuál es el precio por mayor","por mayor"]){
      const after=await reply(channel,q,custom);
      assert.match(after!,/3 unidades del mismo modelo/);
      assert.match(after!,/nombre o una foto/);
    }
    assert.equal(await reply(channel,"hola su dirección",custom),custom.location);
    assert.match((await reply(channel,"quiero hacer un pedido",custom))!,/recojo en tienda/);
  });
  test(channel+" conserva el destino, la cotización previa y la elección de agencia",async()=>{
    for(const q of ["para envío a provincia por favor","envío provincia","quiero para provincia","envías a provincia","tienen envío a todo Perú","hacen envíos a provincias"]){
      const after=await reply(channel,q,custom);
      assert.match(after!,/agencia/);
      assert.match(after!,/antes del pago/);
      assert.doesNotMatch(after!,/S\/|Pedido TEST/);
    }
  });
  test(channel+" respeta el modo de catálogo y conserva la categoría al pedir precio por mayor",async()=>{
    const q="Buenas tardes catálogo de ventiladores al por mayor porfavor";
    const answer=await reply(channel,q,custom);
    assert.match(answer!,/catalogo\?buscar=ventilador/);
    assert.match(answer!,/3 unidades/);
    assert.match(answer!,/nombre o una foto/);
    const portal=await reply(channel,"ver catálogo",{...defaults,catalog:"portal"});
    assert.match(portal!,/Catálogo oficial/);
    assert.match((await reply(channel,"ver catálogo",defaults))!,/Generar mi pedido/);
    assert.equal(await reply(channel,"ver catálogo",{...defaults,catalog:"advisor"}),undefined);
    assert.equal(serviceInquiry(q,{...custom,catalog:"advisor"}),undefined);
  });
}
test("No aplicar atajos comerciales ante comprobantes, reclamos ni rechazos",()=>{
  for(const q of ["ya pagué para envío a provincia","no quiero comprar por mayor","reclamo por envío a provincia","no quiero el catálogo de ventiladores al por mayor","asesora para envío a provincia"])
    assert.equal(serviceInquiry(q,custom),undefined);
});
