import test from "node:test";
import assert from "node:assert/strict";
import {defaults,initialTraining,policySchema} from "./astra-policy";
import {priority,limaDay,closingQuestion} from "./astra-training";
import {budgetOption} from "./astra-sales-followup";
import {planCart} from "./astra-chat-cart";
import {comparisonDraft} from "./astra-product-quote";
const c={codes:["N1368","O970"],name:"Prueba",start:"2026-12-21",end:"2026-12-22",enabled:true};
const p={...defaults,training:{...initialTraining,campaigns:[c]}};
const rows=[{code:"N1900"},{code:"O970"},{code:"N1368"}];
test("El carrito aplica la estrategia de está caro y respeta una petición de descuento",async()=>{
  const db={product:{findFirst:async()=>({code:"N422",name:"Enfriador de aire",stockUnits:8,unitPrice:49,wholesalePrice:39,wholesaleMinQty:3,brand:"",category:"Hogar",specifications:[]}),findMany:async()=>[]}} as unknown as Parameters<typeof planCart>[0];
  for(const ch of ["WHATSAPP","MESSENGER"] as const)for(const objection of ["auto","budget","published","compare"] as const){
    const ask=(raw:string)=>planCart(db,ch,raw,"PRUEBA",{choices:["N422"]},[],{...defaults,training:{...initialTraining,objection}});
    const answer=await ask("Está caro");
    assert.match(answer!.text,/49.00/);
    assert.match(answer!.text,objection==="auto"?/preparo/:objection==="published"?/publicados/:/presupuesto/);
    const discount=await ask("me haces un descuento");
    assert.match(discount!.text,/precios fijos/);
    assert.equal(discount?.cart.proposedQty,1);
  }
});
test("Campañas de Lima solo priorizan coincidencias vigentes y conservan la selección exacta",()=>{
  assert.equal(limaDay(Date.parse("2026-12-21T04:59:00Z")),"2026-12-20");
  for(const d of [c.start,c.end])assert.deepEqual(priority(rows,"parlantes",p,d),[rows[2],rows[1],rows[0]]);
  for(const q of ["N1900","modelo JBL 2","más barato","segundo","presupuesto"])assert.deepEqual(priority(rows,q,p,c.start),rows);
  assert.deepEqual(priority(rows,"parlantes",p,"2026-12-23"),rows);
  assert.deepEqual(priority(rows,"parlantes",defaults,c.start),rows);
  assert.equal(priority(rows.slice(0,1),"parlantes",p,c.start).length,1);
  assert.ok(!policySchema.safeParse({...p,training:{...p.training,campaigns:[{...c,start:"2026-12-24"}]}}).success);
  assert.ok(!policySchema.safeParse({...p,training:{...p.training,discount:20}}).success);
  assert.deepEqual(policySchema.parse(defaults),defaults);
});
test("Las preguntas de cierre respetan el trato y los valores anteriores",()=>{
  assert.equal(closingQuestion(defaults,"original"),"original");
  assert.match(closingQuestion({...p,tone:"formal",training:{...p.training,closing:"interest"}},""),/Le interesa/);
  assert.match(closingQuestion({...p,training:{...p.training,closing:"quantity"}},""),/unidades necesitas/);
});
test("Objeciones por presupuesto y precio publicado no alteran los importes",async()=>{
  const db={product:{findFirst:async()=>({code:"N422",name:"Enfriador de aire",stockUnits:8,unitPrice:49,wholesalePrice:39,wholesaleMinQty:3})}} as unknown as Parameters<typeof budgetOption>[0];
  for(const mode of ["published","budget"] as const){
    const reply=await budgetOption(db,"N422",1,mode);
    assert.match(reply!.text,/49.00/);
    assert.match(reply!.text,/39.00/);
    assert.match(reply!.text,mode==="budget"?/presupuesto/:/publicados/);
  }
});
test("La campaña conserva los códigos y el orden de las fichas al cotizar",()=>{
  const products=rows.map(({code})=>({code,id:code,name:"Parlante "+code,stockUnits:9,unitPriceValue:25,unitPrice:"S/ 25",wholesaleMinQty:3}));
  const facts={products,meta:{intent:"semantic-options"}} as unknown as Parameters<typeof comparisonDraft>[0];
  const draft=comparisonDraft(facts,"parlantes",{writer:"",reason:"",history:0,products:[]},{...p,training:{...p.training,campaigns:[{...c,start:"2000-01-01",end:"2099-01-01"}]}});
  assert.equal(draft?.evidence.products[0].code,"N1368");
});
