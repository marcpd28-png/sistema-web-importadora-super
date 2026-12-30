import assert from "node:assert/strict";
import test from "node:test";
import { extractReceipt, mentionsStore } from "./receipt-fields";
import { crossCheck, observeReceipt, receiptAge, type Observation } from "./receipt-vision";
import { imageKeys } from "./receipt-reuse";
import { receiptBalance } from "./payment-balance";
import { paymentEvidence } from "./payment-evidence";
import sharp from "sharp";

const raw = "08:30\n¡Yapeaste! S/ 39.90\nOriginal J.J. S.A.C.\n30 dic. 2026 | 01:03 p. m.\nCódigo de seguridad 0 2 4\nDestino Interbank\nOperación 00012345";
const read = extractReceipt(raw)!;
const visual:Observation = {kind:"receipt",method:"Yape",state:"completed",cents:3990,operation:"00012345",
  sourceBank:"",destinationBank:"Interbank",recipient:"ORIGINAL J J S.A.C.",date:"2026-12-30",time:"13:03",security:"024"};

test("Exige el destinatario real y todos los datos de una misma operación, sin inferir dígitos",()=>{
  assert.equal(crossCheck(read,visual,[raw]),undefined);
  for(const change of [
    {kind:"product"},{kind:"chat"},{kind:"qr"},{kind:"unreadable"},{kind:"other"},
    {state:"pending"},{state:"unknown"},{state:"rejected"},{cents:3991},{method:"Plin"},
    {operation:"12345"},{time:"08:30"},{date:""},{recipient:""},{recipient:"Original JJ SAC tercero"},
    {security:"24"},{security:""},{destinationBank:"BCP"},{sourceBank:"BBVA"},
  ] as Partial<Observation>[]) assert.ok(crossCheck(read,{...visual,...change},[raw]),JSON.stringify(change));
  assert.equal(crossCheck(read,visual,[raw,raw.replace("0 2 4","025")]),"security");
  assert.equal(crossCheck({...read,details:{...read.details,store:false}},visual,[raw]),"recipientUnknown");
});

test("No sustituye corchetes ni caracteres perdidos por la J del beneficiario",()=>{
  for (const value of ["ORIGINAL J.J. S.A.C.","Original JJ SAC","Original J J SAC"]) assert.ok(mentionsStore(value));
  for (const value of ["Original J] SAC","Original Jj] SAC","Original J SAC","Original JJ1 SAC"]) assert.ok(!mentionsStore(value));
});

test("Otros medios no requieren el código de Yape y distinguen bancos",()=>{
  for (const [title,method] of [["Plineaste","Plin"],["Transferencia exitosa","Transferencia"],["Constancia de depósito","Depósito"]] as const) {
    const text = title+" S/ 39.90\nOriginal JJ SAC\n30 de diciembre de 2026 13:03\nDesde BCP\nDestino Interbank\nOperación 00012345";
    assert.equal(crossCheck(extractReceipt(text)!,{...visual,method,security:"",sourceBank:"BCP"},[text]),undefined);
  }
});

test("Fecha local de Lima, medianoche, pagos antiguos, fechas inválidas y futuras",()=>{
  const received = new Date("2026-12-30T18:04:00Z");
  assert.equal(receiptAge(read,received,new Date(+received-90000)),undefined);
  assert.equal(receiptAge(read,new Date(+received+86400000)),"old");
  assert.equal(receiptAge(read,received,new Date(+received+600000)),"old");
  assert.equal(receiptAge(read,new Date(+received-600000)),"future");
  assert.equal(receiptAge({...read,details:{...read.details,date:"31/02/26"}},received),"date");
  assert.equal(receiptAge({...read,details:{...read.details,date:"30/12/26",time:"12:02 a. m."}},new Date("2026-12-30T05:04:00Z")),undefined);
});

test("Una alerta invalida el cálculo y la etiqueta del cliente",()=>{
  const proofs=[{detectedMethod:"Yape",receiptDetails:{...read.details,warning:"beneficiary" as const}}];
  assert.equal(paymentEvidence({reportedMethod:"Yape",proofs}).key,"conflict");
  assert.deepEqual(receiptBalance(3990,proofs),{review:true});
});

test("Lector visual aislado, sin datos del pedido, sin guardar respuestas y con fallos cerrados",async t=>{
  for (const [key,value] of Object.entries({OPENAI_API_KEY:"local-fixture",SUPER_BOT_LIVE_AI_ENABLED:"true",ASTRA_RECEIPT_VISION:"1"})) {
    const old=process.env[key]; process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
  const bytes=Buffer.from("test-only");
  let body="";
  const seen=await observeReceipt(bytes,async (_,options)=>{
    body=String(options?.body);
    return Response.json({status:"completed",output_text:JSON.stringify(visual)});
  });
  assert.equal(JSON.parse(body).store,false);
  assert.ok(!body.includes(visual.operation) && !body.includes(visual.recipient));
  assert.deepEqual(seen,visual);
  for(const fn of [async()=>Response.json({status:"incomplete"}),async()=>Response.json({status:"completed",output_text:"{}"}),
    async()=>new Response(null,{status:429}),async()=>{throw Error("timeout");}])
    assert.equal(await observeReceipt(bytes,fn),null);
  process.env.ASTRA_RECEIPT_VISION="0";
  let calls=0;
  assert.equal(await observeReceipt(bytes,async()=>{calls++;return new Response();}),null);
  assert.equal(calls,0);
});

test("Reconoce el mismo contenido al recortar los márgenes",async()=>{
  const original=await sharp(Buffer.from('<svg width="640" height="480"><rect width="640" height="480" fill="white"/><rect x="100" y="100" width="310" height="60" fill="navy"/><circle cx="320" cy="280" r="70" fill="black"/></svg>')).png().toBuffer();
  const crop=await sharp(original).extract({left:33,top:52,width:515,height:367}).png().toBuffer();
  const a=await imageKeys(original,original), b=await imageKeys(crop,crop);
  assert.notEqual(a.fileKey,b.fileKey);
  assert.equal(a.cropKey,b.cropKey);
});
