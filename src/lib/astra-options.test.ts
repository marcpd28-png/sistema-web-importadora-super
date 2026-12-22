import assert from "node:assert/strict";
import test from "node:test";
import {optionKeys,selected,type OptionKey} from "./astra-options";
import {defaults,policySchema,initialTraining,baseBehavior,type Evidence} from "./astra-policy";
import directory from "./superbot-directory.json";
import {planCart} from "./astra-chat-cart";
import {serviceInquiry,clarification} from "./astra-inquiry-routing";
import {verifiedText} from "./astra-dispatch";
import {followupWindow} from "./astra-resume-quote";
import {resolutionText} from "./astra-sales-resolution";
import {renderSequence} from "./astra-photo-sequence";
import {walletReply} from "./astra-wallet";
import type {prisma} from "./prisma";

const config=(...options:OptionKey[])=>policySchema.parse({...defaults,training:{...initialTraining,options}});
const ev:Evidence={writer:"Atención de la tienda",history:0,products:[],reason:"Información verificada de la tienda"};
test("Cada ajuste de la biblioteca tiene dos opciones y conserva la configuración heredada",()=>{
  const old={...defaults,training:{...initialTraining,behavior:{...baseBehavior,minutes:30},closing:"interest"}};
  assert.deepEqual(policySchema.parse(old),old);
  const inline=directory.filter(r=>r.option);
  assert.deepEqual(inline.map(r=>r.option).sort(),[...optionKeys].sort());
  assert.ok(inline.every(r=>r.choices.length===2&&r.note));
  assert.ok(directory.every(r=>r.edit||r.note));
  for(const k of optionKeys){
    const p=policySchema.parse(JSON.parse(JSON.stringify({...old,training:{...old.training,options:[k]}})));
    assert.equal(p.training?.behavior?.minutes,30);
    assert.equal(p.training?.closing,"interest");
    assert.ok(!selected(defaults,k)&&selected(p,k));
  }
  for(const options of [["pay"],["cart","cart"],["price",false]]){
    assert.equal(policySchema.safeParse({...defaults,training:{...initialTraining,options}}).success,false);
  }
});
test("La respuesta verificada cambia al configurar pagos y pedidos sin confirmar abonos",async()=>{
  const p=config("order","wallet","change","usage");
  for(const [q,re] of [["Aceptan BCP",/producto y la cantidad/],["Quiero hacer un pedido",/recojo en tienda/]] as const){
    const answer=serviceInquiry(q,p);
    assert.match(answer!,re);
    assert.notEqual(answer,serviceInquiry(q,defaults));
    assert.equal(await verifiedText(ev,p,q),answer);
  }
  assert.match(serviceInquiry("Compré un parlante quiero un cambio",p)!,/requiere evaluación/);
  assert.match(clarification("no tengo el código",ev,p)!,/presupuesto/);
  assert.equal(clarification("ya pagué",ev,p),undefined);
  assert.equal(walletReply("P-123",true),walletReply("P-123"));
});
test("Las restricciones de seguimiento solo reducen la ventana permitida",()=>{
  const p=config("hours","reminder");
  const before=new Date("2026-12-21T14:30:00Z"),day=new Date("2026-12-21T16:00:00Z");
  assert.equal(followupWindow(60*60000,before,true),true);
  assert.equal(followupWindow(60*60000,before,true,p),false);
  for(const n of [59,60,74,75,89,90])assert.equal(followupWindow(n*60000,day,true,p),n>=60&&n<75);
});
test("Carrito configurado pide cantidades sin proponer una unidad ni cambiar el precio",async()=>{
  const ask=(q:string,choices:string[],...options:OptionKey[])=>planCart({} as typeof prisma,"WHATSAPP",q,"TEST",{choices},[],config(...options));
  assert.equal((await ask("lo quiero",["N2564"]))?.cart.proposedQty,1);
  const next=await ask("lo quiero",["N2564"],"units");
  assert.match(next!.text,/Cuántas unidades/);
  assert.equal(next!.cart.proposedQty,undefined);
  assert.match((await ask("lo quiero",["N2564","N123"],"number"))!.text,/código/);
  assert.match((await ask("quiero hacer un pedido",[],"order"))!.text,/recojo/);
  assert.match((await ask("lo voy a pensar",[],"pause"))!.text,/aquí estamos/);
});
test("Una foto sin evidencia sigue pidiendo aclaración y nunca cotiza un producto inventado",async()=>{
  for(const [kind,key,re] of [["fan","fan",/instalarías/],["robot","robot",/etiqueta/],["several","uncertain",/describirme/]] as const){
    const e:Evidence={...ev,resolution:{type:"products",visual:true,groups:[{kind:"unknown",codes:[]}],clarifyPhoto:kind}};
    assert.match(resolutionText(e,[],config(key))!,re);
    assert.equal(resolutionText(e,[],{...config(key),images:false}),undefined);
  }
  const album={...ev,sequence:{count:3,selected:2,parts:[]}};
  assert.match((await renderSequence(album,config("crop")))!,/marca y el modelo/);
});
