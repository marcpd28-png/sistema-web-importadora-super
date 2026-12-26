import test from "node:test";
import assert from "node:assert/strict";
import { definitions, runPrivateAgent, type Item } from "./engine";

const a:Item={code:"P101",name:"Ventilador azul",category:"clima",cents:2000,stock:9,src:"/a.jpg"};
const b:Item={...a,code:"P102",name:"Ventilador rojo",cents:1500,src:"/b.jpg"};
const c:Item={...b,code:"P103",category:"juegos"};
type Step = [string,object];
function fixture(rounds:Step[][]) {
  const bodies:string[]=[];
  let active=true;
  const io:Parameters<typeof runPrivateAgent>[3]={
    authorized:async()=>active,
    select:async codes=>codes.flatMap(code=>[a,b,c].find(p=>p.code===code)??[]),
    find:async()=>[a,b,c],
    context:()=>({color:"azul"}),
    quote:(_,q)=>q+" unidades a precio verificado",
    details:()=>["Dos velocidades"],
    policy:topic=>topic==="envio"?"Consultar destino":"Consultar por cajón",
    respond:async body=>{
      bodies.push(body);
      return {model:"gpt-6.3-astra",status:"completed",usage:{input_tokens:400,output_tokens:54},output:[
        {type:"reasoning",encrypted_content:"fixture"},
        ...(rounds.shift()??[]).map(([name,args],index)=>({type:"function_call",call_id:bodies.length+"-"+index,name,arguments:JSON.stringify(args)})),
        {type:"message",content:[{type:"output_text",text:"PAGO CONFIRMADO S/ 0.01"}]}
      ]};
    },
  };
  return {io,bodies,revoke:()=>{active=false;}};
}
const sku={code:a.code};
const price:Step=["consultar_precio",{...sku,quantity:3}];
const stock:Step=["consultar_stock",sku];
const context:Step=["consultar_contexto_comercial",{}];
const product:Step=["obtener_producto",sku];
test("ASTRA privada: nueve definiciones estrictas y sin escritura",()=>{
  assert.equal(definitions.length,9);
  for(const d of definitions){assert.equal(d.strict,true);assert.equal(d.parameters.additionalProperties,false);}
});
test("ASTRA privada: búsqueda encadenada con precio y stock, sin texto inventado",async()=>{
  const f=fixture([[["buscar_productos",{query:"ventilador",limit:3}]],[price,stock]]);
  const r=await runPrivateAgent("precio por 3 ventiladores azules y stock",[],[],f.io);
  assert.match(r.text,/3 unidades/);assert.match(r.text,/Stock: 9/);assert.doesNotMatch(r.text,/PAGO/);
  assert.equal(f.bodies.length,2);assert.match(f.bodies[1],/function_call_output/);assert.match(f.bodies[1],/encrypted_content/);
  assert.equal(JSON.parse(f.bodies[0]).store,false);assert.equal(r.trace.inputTokens,800);
});
test("ASTRA privada: memoria y ficha sin texto duplicado",async()=>{
  const f=fixture([[context,product]]);
  const r=await runPrivateAgent("el segundo",[b.code,a.code],["ventiladores"],f.io);
  assert.equal(r.photo?.src,a.src);assert.equal(r.text,"");assert.deepEqual(r.codes,[a.code]);
});
test("ASTRA privada: comparar y recuperar especificaciones",async()=>{
  const f=fixture([[["comparar_productos",{codes:[a.code,b.code]}],["consultar_especificaciones",sku]]]);
  const r=await runPrivateAgent("compara P101 y P102 con detalles",[],[],f.io);
  assert.match(r.text,/P102/);assert.match(r.text,/Dos velocidades/);
});
test("ASTRA privada: alternativas excluyen original y otras categorías",async()=>{
  const f=fixture([[["buscar_alternativas",{...sku,query:"ventilador",maxCents:null,limit:4}]]]);
  const r=await runPrivateAgent("algo más barato",[a.code],[],f.io);
  assert.deepEqual(r.codes,[b.code]);assert.match(r.text,/Alternativas/);
});
test("ASTRA privada: políticas de la tienda",async()=>{
  const f=fixture([[["consultar_politicas_comerciales",{topic:"envio"}]]]);
  assert.equal((await runPrivateAgent("envío",[],[],f.io)).text,"Consultar destino");
});
test("ASTRA privada: bloqueo antes de llamar al proveedor",async()=>{
  const f=fixture([[stock]]);
  await runPrivateAgent("DNI 00000000",[],[],f.io);
  await runPrivateAgent("precio",[],["pago con tarjeta"],f.io);
  f.revoke();await runPrivateAgent("stock P101",[],[],f.io);assert.equal(f.bodies.length,0);
});
test("ASTRA privada: descartar códigos, cantidades o acciones no autorizadas",async()=>{
  for (const step of [price, ["crear_pedido",sku], ["consultar_stock",{code:b.code}], ["consultar_precio",{...sku,quantity:3,unitPrice:0}]] as Step[]) {
    const f=fixture([[step]]);
    const r=await runPrivateAgent("cotiza 5 unidades P101",[],[],f.io);
    assert.doesNotMatch(r.text,/precio verificado|PAGO|Stock:|P102/);assert.equal(r.photo,undefined);
  }
});
test("ASTRA privada: máximo de ocho llamadas y tres solicitudes",async()=>{
  const f=fixture([Array(9).fill(stock)]);
  const r=await runPrivateAgent("stock P101",[],[],f.io);
  assert.equal(r.trace.tools.length,0);assert.equal(f.bodies.length,1);
  const g=fixture([[context],[product],[stock],[price]]);
  await runPrivateAgent("stock y precio de P101",[],[],g.io);assert.equal(g.bodies.length,3);
});
