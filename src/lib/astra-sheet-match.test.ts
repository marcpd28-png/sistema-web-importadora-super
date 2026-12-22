import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {compareSheets,uniqueSheet} from "./astra-sheet-match";
import {createVisualImageHash} from "./product-visual-image-index";
import {alternativeText,categoryHint,protectedPhoto,supportThread} from "./astra-photo-guide";
import type {ShopAssistantProductCard} from "./shop-assistant-types";
import type {Turn} from "./whatsapp-draft";
import {currentBatch,verifiedText} from "./astra-dispatch";
import {defaults} from "./astra-policy";
import {batchDigest} from "./astra-conversation";

test("Localiza la ficha dentro de un navegador, descarta duplicados y verifica color",async()=>{
  const sheet=await sharp(Buffer.from('<svg width="212" height="333" xmlns="http://www.w3.org/2000/svg"><rect width="212" height="333" fill="white"/><rect width="212" height="65" fill="navy"/><rect x="14" y="84" width="121" height="38" fill="blue"/><rect x="24" y="150" width="172" height="155" fill="green"/><circle cx="93" cy="207" r="55" fill="black"/></svg>')).png().toBuffer();
  const screen=await sharp({create:{width:240,height:535,channels:3,background:"#ddd"}})
    .composite([{input:sheet,left:14,top:112}]).jpeg().toBuffer();
  const row={id:"1",code:"N1067",localImageUrl:"/uploads/products/item.jpg",imageVisualHash:await createVisualImageHash(sheet)};
  const match=await compareSheets(screen,[row],async()=>sheet);
  assert.equal(uniqueSheet(match)?.code,row.code);
  const duplicate=await compareSheets(screen,[row,{...row,id:"2",code:"N1068"}],async()=>sheet);
  assert.equal(uniqueSheet(duplicate),undefined);
  const wrong=await compareSheets(screen,[row],async()=>sharp(sheet).negate().png().toBuffer());
  assert.equal(uniqueSheet(wrong),undefined);
});
test("El menú Cuenta no oculta la ficha y nunca elimina una referencia bancaria",()=>{
  const menu="tiendavirtualsuper.com\nInicio\nO\nCuenta\nA\nCategorías\nN1067";
  assert.ok(!protectedPhoto(menu,true));
  assert.ok(protectedPhoto(menu,false));
  for(const note of ["cuenta bancaria","Nro. de operación","Yapeaste","Plin","comprobante","depósito"])
    assert.ok(protectedPhoto(menu+"\n"+note,true));
});
test("Las referencias visuales solo justifican alternativas, nunca el precio del anuncio",()=>{
  assert.equal(categoryHint("Ahorrale horas llamadas sincronización"),"watch");
  assert.equal(categoryHint("Estabilizador Kfreed Gimball Q09 149.90"),"gimbal");
  assert.equal(categoryHint("tablets para niños con Android"),"tablet");
  assert.equal(categoryHint("funda para tablet infantil android"),undefined);
  assert.equal(categoryHint("Yapeaste Estabilizador Gimbal Q09"),undefined);
  const p={id:"1",code:"N2321",name:"Trípode Gimbal Q625",unitPrice:"S/ 89",unitPriceValue:89,stockUnits:1} as ShopAssistantProductCard;
  const answer=alternativeText("gimbal",p)!;
  assert.match(answer,/alternativa.*Q625.*S\/ 89/);
  assert.doesNotMatch(answer,/149|Desde 3/);
  assert.equal(alternativeText("gimbal",{...p,stockUnits:0}),undefined);
  assert.equal(alternativeText("tablet",p),undefined);
});
test("Un Game Stick con problemas no inicia otra cotización y los adjuntos cambiados invalidan la respuesta",async()=>{
  const first={id:"a",media:{id:"file",kind:"image"},content:"",direction:"INBOUND",senderType:"CUSTOMER",createdAt:new Date(10000),messageType:"TEXT",status:"sent"} as Turn;
  const history=[first,{...first,media:undefined,id:"b",createdAt:new Date(1000),content:"Compré un Game Stick y no carga"}];
  assert.ok(supportThread(history));
  const ev={photoGuide:{topic:"tablet" as const,attachmentId:"file"},medium:"image" as const,products:[],reason:"",writer:"",history:0,batchDigest:batchDigest([first])};
  const check=(turns:Turn[])=>currentBatch({messageId:"a",conversationId:"1",channel:"MESSENGER"},turns,new Date(0),ev,12,18000);
  assert.equal(check(history),undefined);
  assert.equal(check([{...first,media:{kind:"image",id:"changed"}}]),undefined);
  assert.equal(check([first]),"consulta de foto tablet");
  assert.equal(await verifiedText(ev,{...defaults,images:false},check([first])!),undefined);
});
