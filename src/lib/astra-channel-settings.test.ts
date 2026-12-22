import assert from "node:assert/strict";
import test from "node:test";
import {baseBehavior,channels,defaults,initialTraining,policySchema,type Policy} from "./astra-policy";
import {prepareDraft} from "./astra-decision";
import {verifiedText} from "./astra-dispatch";
import {followupWindow} from "./astra-resume-quote";
import {shoppingInquiry,clarification} from "./astra-inquiry-routing";
import {planCart} from "./astra-chat-cart";
import {verifiedRule} from "./astra-training";
import type {prisma} from "./prisma";

const unused=async()=>assert.fail("unexpected external call");
const settings:Policy={...defaults,training:{...initialTraining,behavior:{...baseBehavior,
  destination:"agency",wholesale:"code",carton:"formal",followup:"requested",clarification:"usage"}}};
const ev={writer:"Atención de la tienda",history:0,products:[],reason:"Información verificada de la tienda"};
const local={} as typeof prisma;

test("Una regla heredada sigue privada y solo se automatiza una pregunta cerrada con coincidencia exacta",async()=>{
  const phrase="qué ofertas tienen";
  const rule={phrase,reply:"Pregunta privada"};
  const p={...defaults,rules:[{...rule,automatic:"budget" as const}]};
  const before={...defaults,rules:[rule]};
  for(const channel of channels){
    const message="¿Qué ofertas tienen?";
    const context={message,channel,recentMessages:[]};
    const deps={findFacts:unused,compose:unused};
    const a=await prepareDraft(context,deps,before);
    const b=await prepareDraft(context,deps,p);
    assert.ok(a.status===200 && b.status===200);
    assert.equal(await verifiedText(a.evidence,before,message),undefined);
    assert.match(b.text,/presupuesto/);
    assert.equal(await verifiedText(b.evidence,p,message),b.text);
    assert.equal(await verifiedText(b.evidence,before,message),undefined);
    assert.equal(await verifiedText(b.evidence,p,message+" para Yape"),undefined);
    assert.equal(await verifiedText(b.evidence,p,"Hola, "+message),undefined);
    assert.equal(await verifiedText({...b.evidence,medium:"image"},p,message),undefined);
  }
  for(const phrase of ["mi pedido","quiero consultar un pago","devolución de productos","busco asesor","comprar por cajón","ofertas 999999999","no quiero comprar","hola"]){
    assert.equal(verifiedRule({...p,rules:[{...p.rules[0],phrase}]},phrase),undefined);
  }
});
test("La venta y el envío verificado aplican preguntas del canal y conservan los límites de venta",async()=>{
  for(const [q,re] of [["¿Desde cuántas unidades es por mayor?",/nombre o una foto/],["Quiero comprar por cajón",/asesora le atenderá/],["¿Hacen envíos a provincia?",/agencia/]] as const){
    const text=shoppingInquiry(q,settings);
    assert.match(text!,re);
    assert.notEqual(text,shoppingInquiry(q,defaults));
    assert.equal(await verifiedText(ev,settings,q),text);
    for(const channel of ["MESSENGER","WHATSAPP"] as const){
      const cart=await planCart(local,channel,q,"TEST",{},[],settings);
      if(cart)assert.match(cart.text,re);
    }
  }
  assert.match(shoppingInquiry("¿Desde cuántas unidades es por mayor?",settings)!,/3 unidades del mismo modelo/);
  assert.equal(clarification("ya pagué",ev,settings),undefined);
  assert.match(clarification("algo diferente",ev,settings)!,/para qué/);
  assert.equal(policySchema.safeParse({...settings,training:{...settings.training,behavior:{...baseBehavior,minutes:1}}}).success,false);
});
test("El seguimiento configurable no adelanta recordatorios ni amplía horarios",()=>{
  const day=new Date("2026-12-21T16:00:00Z"),hour=3600000;
  const change=(config:Partial<typeof baseBehavior>)=>({...settings,training:{...initialTraining,behavior:{...baseBehavior,...config}}});
  assert.equal(followupWindow(hour,day,false,settings),false);
  assert.equal(followupWindow(hour,day,true,settings),true);
  assert.equal(followupWindow(hour,day,true,change({followup:"off"})),false);
  assert.equal(followupWindow(hour/3,day,false,change({minutes:30})),false);
  assert.equal(followupWindow(hour/2,day,false,change({minutes:30})),true);
  assert.equal(followupWindow(hour,new Date("2026-12-21T06:00:00Z"),false,settings),false);
});
