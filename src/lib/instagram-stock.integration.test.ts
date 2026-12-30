import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import { defaults } from "./astra-policy";
import { instagramControl, instagramStockTurn, setInstagramStock } from "./instagram-stock";
import { directSales, salesIO } from "./astra-direct-sales";
import { socialStockReply } from "./astra-sales-photos";
import type { SocialMessage } from "./social-inbox";

const url = new URL(process.env.DATABASE_URL || "file:///unset");
const local = url.hostname==="127.0.0.1" && url.searchParams.get("schema")==="ig_stock_test" && process.env.WEB_CHAT_TEST==="1";

test("Agotados en Instagram Direct, Messenger y WhatsApp sin contactar a clientes", {skip:!local}, async t=>{
  const since=Date.now()-5000;
  const control={inboxId:"27",since};
  const createdAt=new Date().toISOString();
  const conversation={id:"70",botEnabled:true,contactInboxes:[{id:"101",inboxId:"27",channel:"instagram",
    lastIncomingMessageAt:createdAt,inbox:{name:"Test"}}]};
  const text="¿Tienes stock de N2589?";
  const message={id:"90",contactInboxId:"101",text,type:"message",messageType:"incoming",createdAt,deletedAt:null,sendError:null};
  const file={name:"catalog.jpg",size:123,mimeType:"image/jpeg",url:"https://example.invalid/photo",path:"test"};
  t.after(async()=>{await prisma.$disconnect();});
  await prisma.product.createMany({data:[
    {code:"N2589",name:'VENTILADOR 3 EN 1 DE 18" CON CONTROL REMOTO',unitPrice:199,stockUnits:0},
    {code:"N2590",name:"VENTILADOR DE PIE CON MOTOR DC INNOS",unitPrice:149,stockUnits:8},
    {code:"N540",name:"VENTILADOR INDUSTRIAL DE 18”",technicalSpecs:"Montaje: pared, mesa y pedestal",unitPrice:169,stockUnits:1},
    {code:"N490",name:"VENTILADOR DE CARRO",unitPrice:19,stockUnits:3},
  ].map(p=>({...p,slug:p.code.toLowerCase(),isVisible:!!p.stockUnits,localImageUrl:"/uploads/products/"+p.code+".webp"}))});
  await prisma.astraDeliveryChannel.createMany({data:["INSTAGRAM_STOCK:27","MESSENGER","MESSENGER_VENTAS","WHATSAPP_VENTAS"]
    .map(channel=>({channel,enabledFrom:new Date(since)}))});
  assert.deepEqual(await instagramControl(),control);
  const check=(value:string)=>{
    assert.match(value,/N2589.*agotado.*😔[\s\S]*N540.*169\.00[\s\S]*N2590.*149\.00/);
    assert.doesNotMatch(value,/N490|199\.00/);
  };
  await t.test("La consulta identifica el agotado y descarta pagos y productos disponibles",async()=>{
    for (const input of [text,"Fotos de N2589","Tienes ventiladores 3 en 1 de 18 pulgadas"]) {
      const reply=await socialStockReply(input,defaults);
      check(reply!.text);
      assert.deepEqual(reply!.photos.map(p=>p.code),["N540","N2590"]);
    }
    for(const input of ["Tienes stock de N540","Ya pagué el N2589","Quiero un asesor","Fotos de ZX900"]) {
      assert.equal(await socialStockReply(input,defaults),undefined);
    }
  });
  for(const channel of ["MESSENGER","WHATSAPP"] as const) await t.test(channel+" prioriza la oferta con precios antes de derivar",async()=>{
    const msg={channel,conversationId:"65",messageId:"120",receivedAt:new Date(),text,files:[]};
    const thread={...msg,canNotify:true,enabled:true,name:"Test",address:"",lastId:msg.messageId,
      previousId:"",previousBot:false,previousText:"",incoming:[msg],inboxId:"52",hadAgent:false};
    const sent:string[]=[];
    const io:typeof salesIO={...salesIO,enabled:async()=>true,read:async()=>thread,
      products:async(_,products)=>({products,...(channel==="MESSENGER"?{messenger:file}:{wa:"file"})}),
      post:async(_,body,_id,attachment)=>{
        check(body);
        sent.push(...(attachment?.products??[]).map(p=>p.code));
        return "102";
      }};
    await directSales({...msg,state:"running"},io,channel==="MESSENGER");
    assert.deepEqual(sent,["N540","N2590"]);
  });
  let last:SocialMessage & {type:string}=message;
  const sent:string[]=[];
  const io:NonNullable<Parameters<typeof instagramStockTurn>[2]>={
    latest:async()=>last, enabled:async()=>true,
    upload:async photos=>{assert.deepEqual(photos.map(p=>p.code),["N540","N2590"]);return file;},
    send:async(id,inbox,key,part)=>{
      assert.equal(id,conversation.id);assert.equal(inbox,control.inboxId);
      assert.ok(key);
      if("text" in part)check(part.text);
      sent.push("text" in part?"text":"photo");
      last={...last,id:String(300+sent.length),messageType:"outgoing"};
      return last;
    },
  };
  await t.test("Solo directos nuevos de la cuenta habilitada y sin intervención humana",async()=>{
    await instagramStockTurn({...conversation,assignedUserId:"32"},control,io);
    await instagramStockTurn({...conversation,botEnabled:false},control,io);
    await instagramStockTurn(conversation,{...control,inboxId:"20"},io);
    for(const override of [{type:"comment"},{createdAt:new Date(since-1).toISOString()},{contactInboxId:"30"}]){
      last={...message,...override};await instagramStockTurn(conversation,control,io);
    }
    assert.deepEqual(sent,[]);
  });
  await t.test("Un reintento concurrente no duplica ni la advertencia ni las fotos",async()=>{
    last=message;
    await Promise.all([1,2].map(()=>instagramStockTurn(conversation,control,io)));
    assert.deepEqual(sent,["text","photo"]);
  });
  await t.test("El inventario, la pausa y los mensajes nuevos se revisan después de preparar las fotos",async()=>{
    last={...message,id:"91"};
    await instagramStockTurn(conversation,control,{...io,upload:async()=>{last={...message,id:"92"};return file;}});
    await instagramStockTurn(conversation,control,{...io,upload:async()=>{
      await prisma.product.update({where:{code:"N540"},data:{stockUnits:0}});return file;
    }});
    await prisma.product.update({where:{code:"N540"},data:{stockUnits:1}});
    last={...message,id:"93"};
    await instagramStockTurn(conversation,control,{...io,upload:async()=>{await setInstagramStock("27",false);return file;}});
    assert.deepEqual(sent,["text","photo"]);
  });
});
