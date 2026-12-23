import test from "node:test";
import assert from "node:assert/strict";
import {albumPrompt,photoSeries,positionOf,quotedPosition,renderSequence,sequenceDraft} from "./astra-photo-sequence";
import {defaults,type Evidence} from "./astra-policy";
import type {Turn} from "./whatsapp-draft";
import {currentBatch} from "./astra-dispatch";
import {inquiryDigest} from "./astra-sales-context";
import {galleryCaptions} from "./astra-product-delivery";
import {operationalPhoto,protectedPhoto} from "./astra-photo-guide";
import {matchesSheet,reviewedSheet,sheets} from "./astra-reviewed-sheets";
import {alternativeText,type PhotoTopic} from "./astra-photo-guide";
import {isAlbumPrompt} from "./astra-photo-sequence";

test("Referencias revisadas distinguen sustitutos, fichas y consultas sin precio",async()=>{
  assert.equal(reviewedSheet(Buffer.from("foto de otro artículo")),undefined);
  const hints=Object.keys(sheets).map((key,i)=>({position:i+1,topic:key as PhotoTopic}));
  const prompt=albumPrompt(24,hints);
  assert.ok(isAlbumPrompt(prompt));
  assert.ok(prompt.includes("base del envase"));
  const ev:Evidence={medium:"image",history:0,reason:"",writer:"",products:[],
    sequence:{count:24,selected:17,hints:[{position:17,topic:"buds"}],parts:[]}};
  assert.match((await renderSequence(ev,defaults))!,/Foto 17 .*funda/);
  const c={id:"1",name:"Adaptador USB WIFI LK-600M",code:"N1573",stockUnits:2,unitPrice:"S/ 25",unitPriceValue:25} as Card;
  assert.match(alternativeText("wifi",c)!,/Bluetooth sin confirmar/);
  assert.equal(alternativeText("wifi",{...c,stockUnits:0}),undefined);
  assert.equal(alternativeText("wifi",{...c,name:"otro adaptador"}),undefined);
  assert.equal(alternativeText("buds",c),undefined);
  const exact={...c,code:"N1368",name:"SQ SOPORTE CON PARLANTE COD WYS-2301BT"};
  assert.ok(matchesSheet("speaker",exact));
  assert.equal(alternativeText("speaker",exact),undefined);
});

test("Una ficha de cable USB con transferencia de datos no invalida las demás fotos",()=>{
  assert.equal(operationalPhoto("Cable USB con transferencia de datos y carga"),false);
  assert.equal(operationalPhoto("CABLE TRANSFERENCIA 3 SUPER FAST"),false);
  assert.equal(operationalPhoto("USB Wifi formas de pago"),false);
  assert.equal(protectedPhoto("USB Wifi formas de pago"),true);
  assert.equal(operationalPhoto("Pago realizado"),true);
  for(const text of ["transferencia", "Pago por cable transferencia 3 super fast","USB transferencia de datos, transferencia bancaria","Cable USB transferencia de datos Yapeaste"])
    assert.ok(operationalPhoto(text));
});
import type {ShopAssistantProductCard as Card} from "./shop-assistant-types";

function photo(i:number):Turn{
  return {id:String(i),content:"Imagen",direction:"INBOUND",senderType:"CUSTOMER",messageType:"TEXT",
    status:"sent",createdAt:new Date(5000+i*500),media:{kind:"image",id:"a"+i},};
}
const shots=(count:number)=>Array.from({length:count},(_,i)=>({...photo(count-i),content:"El cliente compartió una imagen sin contenido verificado."}));
const cards=[
  {code:"N1445",name:"SMARTWATCH PRO-W13",technicalSpecs:"Llamadas desde el reloj"},
  {code:"N2321",name:"Trípode Gimbal Q625"},
  {code:"O1135-PINK",name:"Blackview Link Lite Kids Pink"},
].map((p,i)=>({...p,id:String(i+1),stockUnits:4,unitPrice:"S/ 100",unitPriceValue:100})) as Card[];
const load=async (records:{code:string}[])=>records.map(r=>cards.find(c=>c.code===r.code)!);
const identify:Parameters<typeof sequenceDraft>[4]=async(_channel,_chat,turns)=>{
  const id=turns[0].media!.id;
  const i=Number(id.startsWith("shop:photo-")?id.slice(-3,-2):id.slice(1))-1;
  if(i===0)await new Promise(resolve=>setTimeout(resolve,15));
  const card=cards[i];
  if(!card)return;
  const topic=(["watch","gimbal","tablet"] as const)[i];
  return {status:200 as const,text:"",evidence:{medium:"image",history:0,reason:"",writer:"",
    photoGuide:{topic,attachmentId:id},products:[{...card,photo:null,price:card.unitPrice}]}};
};
test("Tres respuestas conservan el orden y el precio de cada imagen aunque la primera tarde",async()=>{
  const turns=shots(3);
  const web=turns.map(t=>{
    const id="shop:photo-"+t.id.padStart(64,"0")+":0";
    return {...t,id,media:{kind:"image" as const,id}};
  });
  const webDraft=await sequenceDraft("WEB","c",web,defaults,identify,load);
  assert.ok(webDraft?.status===200);
  assert.equal(webDraft.evidence.sequence?.parts.length,3);
  const draft=await sequenceDraft("WHATSAPP","c",turns,defaults,identify,load);
  assert.ok(draft?.status===200);
  const ev:Evidence=draft.evidence;
  assert.deepEqual(ev.products.map(p=>p.code),cards.map(p=>p.code));
  const captions=galleryCaptions(draft.text,cards.map(p=>p.code));
  assert.equal(captions?.length,3);
  captions?.forEach((line,i)=>{
    assert.ok(line.includes("Foto "+(i+1)));
    assert.ok(line.includes(cards[i].code));
    assert.ok(!line.includes(cards[(i+1)%3].code));
  });
  ev.batchDigest=inquiryDigest(turns,12,ev);
  const check=(messages:Turn[])=>currentBatch({channel:"WHATSAPP",messageId:"3",conversationId:"c"},messages,new Date(0),ev,12,16000,new Date(0));
  assert.equal(check(turns),"serie de imagenes");
  assert.equal(check([turns[0],turns[2],turns[1]]),undefined);
  assert.equal(check([turns[0],turns[2]]),undefined);
  assert.equal(await renderSequence(ev,defaults,async q=>(await load(q)).reverse()),undefined);
  assert.equal(await renderSequence(ev,defaults,async q=>(await load(q)).map(c=>({...c,stockUnits:0}))),undefined);
});
test("Una serie de 24 conserva posiciones, incluso si hay imágenes sin coincidencia",async()=>{
  const turns=shots(24);
  const draft=await sequenceDraft("WHATSAPP","c",turns,defaults,identify,load);
  assert.ok(draft?.status===200);
  assert.match(draft.text,/24 fotos/);
  assert.equal(draft.evidence.products.length,0);
  const answer={...photo(26),media:undefined,content:"la segunda foto"};
  const prompt:Turn={...photo(25),media:undefined,content:draft.text,astraReply:true,direction:"OUTBOUND",senderType:"BOT"};
  const selected=await sequenceDraft("WHATSAPP","c",[answer,prompt,...turns],defaults,identify,load);
  assert.ok(selected?.status===200);
  assert.match(selected.text,/Foto 2 .*N2321/);
  assert.doesNotMatch(selected.text,/N1445|O1135/);
  assert.equal(photoSeries([answer,{...prompt,astraReply:false},...turns]),undefined);
  assert.equal(photoSeries([answer,{...prompt,content:albumPrompt(12)},...turns]),undefined);
  assert.equal(photoSeries([answer,prompt,...turns.slice(1)]),undefined);
});
test("Messenger con varios adjuntos, límites de conversación y números de foto",()=>{
  const album={...shots(1)[0],media:{kind:"multiple" as const,id:"",images:["a1","a2","a3"]}};
  assert.deepEqual(photoSeries([album])?.items.map(t=>t.media?.id),album.media.images);
  assert.equal(photoSeries([{...album,content:"Ya pagué, voucher"}]),undefined);
  assert.equal(photoSeries([{...album,media:{...album.media,images:["x","x"]}}]),undefined);
  assert.equal(photoSeries([shots(2)[0],{...photo(1),direction:"OUTBOUND"}]),undefined);
  assert.equal(photoSeries(shots(31)),undefined);
  assert.equal(positionOf("la última"),-1);
  assert.equal(positionOf("foto 24"),24);
  const follow={...photo(4),media:undefined,content:"¿Cuánto cuestan?"};
  assert.equal(photoSeries([follow,...shots(3)])?.items.length,3);
  assert.equal(photoSeries([{...follow,content:"la segunda foto"},...shots(3)])?.selected,2);
  assert.equal(photoSeries([{...follow,content:"2"},...shots(3)]),undefined);
  assert.equal(quotedPosition("la segunda foto, 3 unidades",3),"opcion 2 3 unidades");
  assert.equal(quotedPosition("la segunda",3),"opcion 2");
  for(const t of ["2 soles","yape 3","3 unidades","foto 5","si"])assert.equal(quotedPosition(t,3),undefined);
});
