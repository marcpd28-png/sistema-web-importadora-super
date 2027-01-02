import assert from "node:assert/strict";
import {test} from "node:test";
import nextHeaders from "next/headers";
import {GET, POST} from "../app/admin/mensajes/astra/ventas/automatico/route";
import {demo} from "../../scripts/sales-vps-files";
import {confirmedSales} from "./confirmed-sale";

test("El QR y los controles no están disponibles sin autenticación",async t=>{
  t.mock.method(nextHeaders,"cookies",async()=>({get:()=>undefined}));
  const response=await GET();
  assert.equal(response.status,403);
  assert.match(response.headers.get("Cache-Control")||"",/no-store/);
  const origin="https://tiendavirtualsuper.com";
  for(const action of ["pair","qr","pause","resume","deliver"]){
    const denied=await POST(new Request(origin,{method:"POST",headers:{origin,"X-Super-Ventas":"1"},body:JSON.stringify({action})}));
    assert.equal(denied.status,403);
  }
});
test("La prueba no necesita pedidos reales, sesiones ni el ERP",async()=>{
  const message=await demo();
  assert.match(message.text,/NO DESPACHAR/);
  assert.equal(message.files.length,2);
  assert.equal(Buffer.from(message.files[0].data,"base64").subarray(0,5).toString(),"%PDF-");
  assert.equal(Buffer.from(message.files[1].data,"base64").subarray(1,4).toString(),"PNG");
  assert.ok(message.files.every(f=>f.name.includes("DEMO-VPS")));
});
test("La selección exige liquidación y fuente de confirmación",()=>{
  const filter=confirmedSales(new Date());
  assert.deepEqual(filter.settlementKey,{not:null});
  assert.deepEqual(filter.paymentSource,{in:["STAFF","BANK"]});
});
