import test from "node:test";
import assert from "node:assert/strict";
import {inboxCase,parseCase} from "./after-sales-card";
import {assessment} from "./astra-after-sales";
test("Posventa separa el caso, producto, comprobante y falla sin autorizar un cambio",()=>{
  const id="b".repeat(64);
  const content=["Posventa · PV-BBBBBBBBBBBB · Solicitud de cambio","Origen web · Funcionamiento","Producto CP44","Referencia PRUEBA-01","Falla reportada · Sobrecalentamiento del producto","Compra pendiente de verificación.","Pendiente de evaluación técnica."].join("\n");
  const m={externalMessageId:"shop:case-"+id+":0",content,senderType:"CUSTOMER"};
  const row=inboxCase(m);
  assert.equal(row?.code,"CP44");
  assert.equal(row?.receipt,"PRUEBA-01");
  assert.ok(row?.urgent);
  assert.equal(row?.verified,false);
  assert.equal(inboxCase({...m,externalMessageId:null}),undefined);
  assert.equal(inboxCase({...m,content:content.replace("PV-B","PV-A")}),undefined);
  assert.equal(parseCase("Petición sin formulario"),undefined);
  assert.equal(assessment("charge","sobrecalentamiento").category,"Revisión de daños");
  assert.equal(assessment("charge","no carga").category,"Carga o batería");
});
