import {test} from "node:test";
import assert from "node:assert/strict";
import {extractReceipt,receiptMethod} from "./receipt-fields";
import {salesCue,summarize} from "./sales-brief";
import {paymentNotice} from "./astra-wallet";
import {staffPayment,paymentDetails} from "./astra-settlement";

test("Yape sigue siendo Yape cuando el destino es un banco",()=>{
  const evidence=extractReceipt("¡Yapeaste! S/ 289 Original J J Sac 21 dic. 2026 | 07:07 p. m. Destino BBVA Perú Nro. de operación 00123456");
  assert.deepEqual(evidence,{method:"Yape",details:{amountCents:28900,store:true,operation:"00123456",bank:"BBVA",destinationBank:"BBVA",date:"21 dic. 2026",time:"07:07 p. m."}});
});
test("Plin, transferencia, depósito en cuenta, agente y ventanilla",()=>{
  assert.equal(extractReceipt("¡Plineaste! S/ 99,90 Interbank Nº de operación 01234567")?.details.amountCents,9990);
  assert.equal(extractReceipt("Transferencia interbancaria exitosa S/ 1,020.90 Nro de operación 00112233")?.details.amountCents,102090);
  for(const place of ["en cuenta","en efectivo","en agente","en ventanilla"]){
    assert.equal(receiptMethod("BCP Depósito "+place+" Nro. de operación 00332211"),"Depósito");
  }
  assert.equal(paymentNotice("Ya deposité en agente")?.method,"Depósito");
  assert.equal(paymentNotice("¿Dónde deposito?"),undefined);
  const staff={method:"DEPOSITO",amountCents:123,reference:"00123456"};
  assert.ok(staffPayment.safeParse(staff).success);
  assert.ok(!paymentDetails.safeParse(staff).success);
});
test("No adivina campos ni métodos ante evidencia ambigua",()=>{
  for(const msg of ["Yapeaste Plineaste operación","Transferencia exitosa anulada operación","Depósito en cuenta pendiente operación","¿Puedo usar yape?","Pago con plin rechazado operación"])assert.equal(receiptMethod(msg),null);
  const mixed=extractReceipt("Yapeaste S/ 100 S/ 200 operación 00987654 operación 00112233");
  assert.equal(mixed?.details.operation,null);
  assert.equal(mixed?.details.amountCents,null);
});
test("Conteo comercial basado en pedidos y mensajes del cliente",()=>{
  assert.equal(salesCue(undefined,"No quiero comprar"),undefined);
  assert.equal(salesCue(undefined,"¿Cómo pago?")?.rank,3);
  assert.equal(salesCue({rank:1,order:"P-TEST"},"quiero comprar")?.rank,1);
  assert.equal(salesCue({rank:2,task:"shipping"})?.label,"Cotizar envío");
  const brief=summarize([{text:"Quiero 3 ventiladores",incoming:true},{text:"S/ 70 por unidad",incoming:false},{text:"¿Cómo pago?",incoming:true}]);
  assert.equal(brief.title,"Quiere comprar");
  assert.equal(brief.lines.find(([key])=>key==="Consulta previa")?.[1],"Quiero 3 ventiladores");
  assert.equal(summarize([{text:"¿Cómo pago?",incoming:false}]).lines.length,0);
});
test("Los avisos distinguen método y banco receptor",()=>{
  for(const label of ["Deposito","Depósito","depósito en cuenta"])
    assert.deepEqual(paymentNotice("Ya pagué por "+label+" P-0123456789"),{method:"Depósito",number:"P-0123456789"});
  assert.equal(paymentNotice("¿Ya pagué por depósito?"),undefined);
  assert.equal(paymentNotice("Ya transferí al BCP")?.method,"Transferencia");
  assert.equal(paymentNotice("Ya te yapeé al Interbank")?.method,"Yape");
  assert.equal(paymentNotice("Ya transferí por Plin"),undefined);
});
test("Plin en encabezado y campos de envío separados de un banco",()=>{
  const sample="Plin\nBBVA\nImporte S/ 130.00\nEnviado a la cuenta\nNro. de operación 00124589";
  assert.equal(receiptMethod(sample),"Plin");
  for(const addition of ["pendiente","transferencia","Yape","solicitud","depósito","fallido"])
    assert.equal(receiptMethod(sample+" "+addition),null);
  for(const word of ["Plin","Importe","Enviado","cuenta","operación"])
    assert.equal(receiptMethod(sample.replace(word,"")) ,null);
});
test("Los resúmenes conservan respuestas cortas y señalan la siguiente acción",()=>{
  const hello=summarize([{incoming:true,text:"Hola"}]);
  assert.equal(hello.lines[0][1],"Hola");
  const yes=summarize([{incoming:true,text:"Busco un proyector"},{incoming:false,text:"¿Te separo una unidad?"},{incoming:true,text:"Sí"}]);
  assert.equal(yes.lines.find(([k])=>k==="Respuesta")?.[1],"Sí");
  assert.equal(yes.lines.find(([k])=>k==="Propuesta previa")?.[1],"¿Te separo una unidad?");
  for(const text of ["quiero pedir dos","quiero 3 ventiladores","¿Cómo les pago?","Quiero llevar","Me das tu Yape","3 unidades"])assert.ok(salesCue(undefined,text));
  assert.equal(salesCue(undefined,"no quiero comprar"),undefined);
  assert.equal(salesCue(undefined,"¿Ya pagué?"),undefined);
  assert.equal(salesCue({rank:1,conflict:true})?.rank,1);
});
test("Las consultas de garantía mantienen la intención de compra sin confundir una falla",()=>{
  assert.equal(salesCue(undefined,"Quiero comprar ¿tiene garantía?")?.rank,3);
  assert.equal(salesCue(undefined,"3 unidades con garantía")?.rank,4);
  assert.equal(salesCue(undefined,"Quiero 2 cambios por garantía, el mío no funciona")?.label,"Posventa");
  assert.equal(salesCue(undefined,"No quiero comprar, no tiene garantía"),undefined);
});
test("Una ficha o archivo aislado aporta contexto sin inventar una consulta ni revelar sus datos",()=>{
  for(const [text,kind,label] of [["Compartí mis datos de contacto.","TEXT","Contacto recibido"],
    ["Te comparto mi pedido privado","TEXT","Pedido compartido"],["Posventa · detalle privado","TEXT","Solicitud de posventa"],
    ["privado","IMAGE","Imagen recibida"],["privado","audio","Audio recibido"],["privado","document","Documento recibido"]]){
    const result=summarize([{text,incoming:true,kind}]);
    assert.equal(result.title,label);
    assert.ok(result.lines.some(([k])=>k==="Siguiente paso"));
    assert.ok(!JSON.stringify(result).includes("privado"));
  }
  assert.equal(summarize([{text:"Buscar parlantes",incoming:true},{text:"Compartí mis datos de contacto.",incoming:true}]).title,"Buscar parlantes");
  assert.equal(summarize([{text:"Imagen",incoming:false}]).lines.length,0);
});
test("La segunda lectura nunca resuelve evidencias contradictorias por su cuenta",async()=>{
  const {compareScans}=await import("./receipt-fields");
  const first="Yapeaste Operación 01234567";
  assert.equal(compareScans(first,"Yapeaste S/ 50")?.details.amountCents,5000);
  assert.equal(compareScans(first,"Plineaste operación 01234567"),null);
  assert.equal(compareScans(first,"Transacción anulada"),null);
  assert.equal(compareScans(first+" S/ 55",first+" S/ 56")?.details.amountCents,null);
});
