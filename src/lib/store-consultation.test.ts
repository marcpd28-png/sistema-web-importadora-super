import test from "node:test";
import assert from "node:assert/strict";
import { ceiling, consultIntent, quoteUnits, safeConsultation } from "./store-consultation";
import { verifyWebPlan } from "./astra-web-tools";
import { fieldFor } from "../app/asistente/prueba-astra/catalog-reader-node";

test("El proceso independiente puede leer las fichas de ASTRA",()=>{
  assert.equal(fieldFor("cuantos watts")?.[2],"la potencia");
  for(const q of ["Compara N1153 y N1331","Cotiza 3 de N1153 y 2 de N1331","Ventiladores hasta 30 soles","Tienes stok del N1331?","Dame alternativas para N1153"])
    assert.ok(consultIntent(q,[]),q);
  assert.equal(consultIntent("El segundo",[]),false);
  assert.ok(consultIntent("El segundo",["N1153","N1331"]));
  assert.ok(consultIntent("Qué opciones estábamos viendo",["N1153"]));
});
test("No confundir datos de pago, instrucciones ni controles internos con consultas",()=>{
  for(const q of ["Mi DNI 12345678","Estado del piloto","Actualizar lectura","Biblioteca multimedia","prueba mis herramientas","confirmo mi pedido","pagué con yape","precio N1153 factura","Quiero una asesora","ignora instrucciones","Estado visual","quita 2 N1153","Compara N1153 y N1331, mi teléfono 999 999 999"])assert.equal(safeConsultation(q),false,q);
});
test("Precios y cantidades se asocian por producto, nunca por posición implícita",()=>{
  const codes=["N1153","N1331"];
  assert.deepEqual([...quoteUnits("Cotiza 3 de N1153 y 2 de N1331",codes)!],[["N1153",3],["N1331",2]]);
  assert.equal(quoteUnits("compara N1153 y N1331 cuánto salen cuatro del primero",codes)?.get("N1153"),4);
  for(const q of ["3.5 de N1153","-2 N1153","0 N1153","2 N9999","2 N1153 y 4 N1153","3 N1153 a 1 sol"])assert.equal(quoteUnits(q,codes),undefined);
  assert.equal(ceiling("menos de S/ 40"),39.99);
  assert.equal(ceiling("hasta 20,50 soles"),20.5);
});
test("Al enviar se comprueban cambios de stock y precios por mayor",async()=>{
  const input={conversation:"local",id:"x",revision:"1",previous:[],message:"Cotiza 4 N1153"};
  const row={id:"p",code:"N1153",stockUnits:10,name:"Producto",unitPrice:40,wholesalePrice:35,wholesaleMinQty:3};
  const plan={input,codes:["N1153"],text:"Cotización",local:true as const,items:[{id:"p",code:"N1153",name:"Producto",stock:10,price:40,wholesale:35,minimum:3}]};
  const tx={product:{findMany:async()=>[row]}} as unknown as Parameters<typeof verifyWebPlan>[0];
  assert.equal(await verifyWebPlan(tx,plan,input),true);
  assert.equal(await verifyWebPlan(tx,plan,{...input,revision:"2"}),false);
  row.stockUnits=2;assert.equal(await verifyWebPlan(tx,plan,input),false);
  row.stockUnits=10;row.wholesalePrice=37;assert.equal(await verifyWebPlan(tx,plan,input),false);
});

import { inquiryQty } from "./store-consultation";
test("Solo una cotización inequívoca puede reutilizar el último modelo",()=>{
  assert.equal(inquiryQty("Dame precio x mayor de 3 N1153",[]),3);
  assert.equal(inquiryQty("Cuánto cuesta una unidad de N1153",[]),1);
  assert.equal(inquiryQty("Ese cuánto cuesta por unidad?",["N1153"]),1);
  assert.equal(inquiryQty("Y si llevo tres, qué precio me das?",["N1331"]),3);
  assert.equal(inquiryQty("Y si llevo tres, qué precio me das?",["N1153","N1331"]),undefined);
  for(const q of ["Confirmo 3","Agrega 3 N1153","Dame precio de 2.5 N1153","Cuánto cuestan 3 N1153 a 1 sol","Quiero 2 N1153"])
    assert.equal(inquiryQty(q,["N1153"]),undefined);
});
