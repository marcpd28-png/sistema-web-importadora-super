import test from "node:test";
import assert from "node:assert/strict";
import {advisorQuote,buyingIntent} from "./advisor-quote";
import {receiptMethod} from "./astra-receipt-ocr";
import {paymentNotice} from "./astra-wallet";
const p={code:"N422",name:"Enfriador",min:3,stock:5,bulk:39,price:49};
test("Fotos repetidas, cantidades y precio fijo por modelo",()=>{
 const q=advisorQuote([p,p,{...p,code:"B"}],{N422:3,B:2});
 assert.match(q!,/Subtotal S\/ 215.00/);
 assert.equal(advisorQuote([p],{N422:6}),undefined);
 assert.equal(advisorQuote([p],{N422:1.5}),undefined);
 assert.match(advisorQuote([{...p,bulk:null}],{N422:3})!,/147.00/);
});
test("Intención indicativa y avisos, nunca confirmación",()=>{
 assert.equal(buyingIntent("no quiero comprar"),undefined);
 assert.equal(buyingIntent("¿Cómo pago?"),"Intención de compra");
 assert.equal(buyingIntent("ya pagué"),"Revisar abono");
});
test("Yape con destino BBVA, Plin y transferencias",()=>{
 assert.equal(receiptMethod("¡Yapeaste! S/ 25 Destino BBVA Perú Nro. de operación 12345678"),"Yape");
 assert.equal(receiptMethod("¡Plineaste! S/ 15 N° operación 12345678"),"Plin");
 assert.equal(receiptMethod("Transferencia interbancaria exitosa S/ 17 Nro. de operación 12345678"),"Transferencia");
 for(const x of ["¡Yapeaste! Destino BBVA Perú Nro. de operación","¡Plineaste! N° operación","Transferencia interbancaria exitosa Nro. de operación","Yape Plin","Yapeaste transferencia pendiente operación","Constancia de transferencia Yape","Plineaste yapeaste operación","Destino BBVA Perú transacción"]) assert.equal(receiptMethod(x),null,x);
});
test("Asocia el aviso al pedido, sin inferir de preguntas ni planes",()=>{
 for(const method of ["Yape","Plin","Transferencia"]) assert.deepEqual(paymentNotice("Ya pagué por "+method+" P-000000000A"),{method,number:"P-000000000A"});
 assert.equal(paymentNotice("Ya le yapeé")?.method,"Yape");
 assert.equal(paymentNotice("Ya pagué por transferencia bancaria")?.method,"Transferencia");
 for(const s of ["Voy a yapear","¿Aceptan Plin?","No pagué","Ya pagué por Yape o Plin"]) assert.equal(paymentNotice(s),undefined);
});
