import { usageFetch, usageJson } from "./astra-usage";
import { consultIntent, consultStore, consultSnapshot, safeConsultation } from "./store-consultation";
import { buildSellableProductWhere } from "./store-shared";
import { catalogTitle } from "./astra-catalog-retrieval";
import { productFact, technicalTopic } from "./astra-product-facts";
import type { Prisma } from "@prisma/client";
import {prisma} from "./prisma";
import {salesGuard} from "./astra-eligibility";
import {runPrivateAgent, confidential, type Item} from "../app/asistente/prueba-astra/engine";
import { identities, currentOptions } from "@/lib/astra-catalog-retrieval";
import { matchesProductQuery, productQueryTerms } from "@/lib/catalog-query";
import { isAdultAssistantProduct } from "@/lib/shop-assistant";
import { orderUnitPrice, webMoney } from "@/lib/web-order";
import { shippingTerms, cartonReply } from "@/lib/astra-commerce";
import { inactiveCodes } from "@/lib/astra-eligibility";
import { isBlockedPublicProductCode } from "@/lib/public-product-blocklist";
import { shoppingSearch } from "@/lib/astra-shopping";
import { liveSuperBotModel } from "@/lib/super-bot-model";
const sku = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,35}$/;

// This adapter has no access to the private account, saved preferences or pilot ledger.
const ready=()=>process.env.ASTRA_WEB_TOOLS!=="0"&&process.env.SUPER_BOT_LIVE_AI_ENABLED==="true"&&
  !!process.env.OPENAI_API_KEY?.trim()&&liveSuperBotModel()==="gpt-6.3-astra";
let until=0,running=0;
const cooldown=new Map<string,number>();
export type Inquiry={conversation:string;id:string;message:string;previous:string[];revision:string;before?:string[];preferences?:{budget?:number;color?:string};shipping?:string};
export function useWebTools(raw:string,q:string,previous:string[]){
  if(process.env.ASTRA_WEB_TOOLS==="0"||!safeConsultation(raw))return false;
  if(consultIntent(raw,previous))return true;
  if(technicalTopic(raw) && process.env.ASTRA_WEB_TOOLS!=="0")return true;
  if(/\b(precios?|cuesta|cuanto sale|stock|disponibilidad)\b/.test(q)||!ready()||Date.now()<until||raw.length>160||!raw.trim()||confidential(raw)||/[<>]|\p{Cc}/u.test(raw)||
    /\b(personal|correo|cliente|nombre|llamo|envia|ruc|whatsapp|documento|factura|boleta|cuenta|numero|telefono|celular|pedido|orden|pagar|pago|asesor|asesora|cancelar|comprar|agrega|quita|llevo|reservar|delivery|recojo|enviar|despacho|encomienda|banco|reclamo|confirmo|descuento|cajones|unidades?|direccion|provincia|distrito|calle|avenida|ubicacion|mapa|password|email|ignora|instrucciones|sistema|prompt)\b/.test(q))return false;
  // Leave simple requests with the local catalog and preserve every checkout turn.
  return /\b(?:compara\w*|diferencias?|alternativas?|similares?|parecid[oa]s?|mas (?:barat\w*|economic\w*)|recomiend\w*|presupuesto|caracteristicas?|potencia|watts?|duracion|especificaciones?|bateria|funciona|material|medidas?|resistente|capacidad)\b/.test(q)&&
    (previous.length>0||/\b[a-z]{1,8}-?\d{2,}/.test(q)||/recomiend|presupuesto|alternativ/.test(q));
}
export async function webToolPlan(input:Inquiry){
  const {conversation,message,previous}=input;
  if(process.env.ASTRA_WEB_TOOLS==="0" || !safeConsultation(message))return;
  // Resolve catalog-only requests without an external round trip, including
  // when the model is cooling down. Keep specific technical topics grounded.
  if(!technicalTopic(message)||/compar|diferenc|alternativ/i.test(message)){
    const answer=await consultStore(input);
    if(answer)return answer;
  }
  if(technicalTopic(message)&&process.env.ASTRA_WEB_TOOLS!=="0"){
    const online=ready()&&Date.now()>=until&&Date.now()>=(cooldown.get(conversation)??0)&&cooldown.size<1024;
    if(online){
      if(cooldown.size>512)for(const [id,end] of cooldown)if(end<=Date.now())cooldown.delete(id);
      cooldown.set(conversation,Date.now()+3000);
    }
    const spec=await productFact(message,previous,await identities(),online);
    if(!spec)return;
    if(spec.products.length===1 && spec.text.startsWith("No pude verificar")){
      const p=spec.products[0];
      const {technicalAnswer,fieldFor,genericSpec}=await import("../app/asistente/prueba-astra/catalog-reader-node");
      const q=message.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
      if((fieldFor(q)||genericSpec(q)) && !/agua|impermeable|sumerg|lluvia|mojar|resist|compatible|voltaje|voltios/.test(q)){
        const [card]=await currentOptions([p]);
        if(card && !card.artwork?.conflict){
          const details=await technicalAnswer(card,q,[]);
          if(details.startsWith("Según la ficha de ") && details.length<450 && !/https?:|@|[<>]|pago|yape|descuento|asesor|pedido|compra|stock|S\//i.test(details))
            spec.text=details.replace(/^Según la ficha de [^\n]+\n/,"Según la ficha de la tienda, ");
        }
      }
    }
    const items=spec.products.map(p=>({id:p.id,code:p.code,stock:p.stockUnits,price:Number(p.unitPrice),name:p.name,brand:p.brand}));
    return {input,text:spec.text,items,codes:items.map(p=>p.code),spec:true as const};
  }
  if(/\b(?:ignora|reglas|stock|stok|disponibilidad|precio|precios|cuestan?|envios?|delivery|unidades?|piloto|documento|telefono|direccion|cliente|personal|nombre|llamo|celular|ubicacion|avenida|correo|usuario)\b/i.test(message))return;
  if(!ready()||running>=2||Date.now()<until||Date.now()<(cooldown.get(conversation)??0))return;
  if(cooldown.size>512)for(const [id,end] of cooldown)if(end<=Date.now())cooldown.delete(id);
  if(cooldown.size>1024)return;
  cooldown.set(conversation,Date.now()+8000);running++;
  try{
    const {descriptionFacts,technicalAnswer,fieldFor,genericSpec}=await import("../app/asistente/prueba-astra/catalog-reader-node");
    // Only structured preferences from previously accepted turns leave the store.
    const history:string[]=[];
    if(input.preferences?.budget)history.push("Presupuesto hasta "+input.preferences.budget+" soles");
    if(input.preferences?.color)history.push("Color "+input.preferences.color);
    const authorized=async()=>{
      if(!ready()||Date.now()<until)return false;
      const current=await prisma.conversation.findFirst({where:{id:conversation,channel:"WEB",botEnabled:true,assignedUserId:null,status:"REQUIERE_ASESOR"},select:{id:true}});
      if(!current)return false;
      const last=await prisma.chatMessage.findFirst({where:{conversationId:conversation},orderBy:[{createdAt:"desc"},{id:"desc"}],select:{id:true,status:true}});
      return last?.id===input.id&&last.status!=="deleted";
    };
      const rows=(await identities()).filter(p=>p.isVisible && p.stockUnits>0 && Number(p.unitPrice)>1 && sku.test(p.code) &&
        !inactiveCodes.includes(p.code.toUpperCase()) && !isBlockedPublicProductCode(p.code) && !isAdultAssistantProduct(p));
      const byCode=(value:string)=>rows.find(p=>p.code.toUpperCase()===value.toUpperCase());
      type Card = Awaited<ReturnType<typeof currentOptions>>[number];
      const cards=new Map<string,Card>();
      const load=async (records:typeof rows):Promise<Item[]>=>{
        if (!records.length || records.length>20) return [];
        const fresh=await currentOptions(records);
        return fresh.flatMap(p=>{
          if (p.artwork?.conflict || isAdultAssistantProduct(p) || !Number.isSafeInteger(p.stockUnits) || p.stockUnits<1 ||
            !Number.isFinite(p.unitPriceValue) || p.unitPriceValue<=1 || !/^(?:S\/\.?|PEN)\s/.test(p.unitPrice) ||
            /@|https?:|[<>]|\b(?:ignora|instrucciones|responde|descuento)\b/i.test(p.name)) return [];
          cards.set(p.code,p);
          return [{code:p.code,name:p.name.slice(0,120),category:p.category || null,stock:p.stockUnits,
            cents:Math.round(p.unitPriceValue*100),src:p.catalogPhotos?.[0]}];
        });
      };

      const result=await runPrivateAgent(message, previous, history, {
        authorized,
        select: codes=>load(codes.flatMap(c=>byCode(c) ?? [])),
        find: async(q,limit,alt)=>{

          const exact=byCode(q);
          if (!alt && exact) return load([exact]);
          if (!productQueryTerms(q).length) return [];
          const candidates=rows.filter(p=>matchesProductQuery(p,q) && (!alt ||
            (p.category===alt.base.category && p.code!==alt.base.code && Math.round(Number(p.unitPrice)*100)<=alt.max)));
          if (alt) candidates.sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice));
          return (await load(candidates.slice(0,alt?20:limit))).slice(0,limit);
        },
        quote:(item,qty)=>{
          const p=cards.get(item.code)!;
          const price=orderUnitPrice({mode:"unit",quantity:qty,unitPrice:p.unitPriceValue,wholesalePrice:p.wholesalePriceValue,wholesaleMinQty:p.wholesaleMinQty,boxPrice:null});
          const cents=Math.round(price*100);
          if (!Number.isSafeInteger(cents) || cents<=100) throw Error("price");

          return p.code+" · "+qty+" × "+webMoney(cents,"S/")+" = "+webMoney(qty*cents,"S/")+" sin envío";
        },
        details:item=>descriptionFacts(cards.get(item.code)!).slice(0,5),
        policy:topic=>topic==="envio"?shippingTerms:cartonReply,
        context:()=>{
          const memory=shoppingSearch(message,history.map(text=>({role:"user" as const,text})),rows)?.memory;
          return memory ? {query:memory.query,use:memory.use,color:memory.color,min:memory.min,max:memory.max} : {};
        },
        respond:async(body,signal)=>{
          if(!await authorized()||signal.aborted)throw Error("stop");
          const request=JSON.parse(body);
          if(request.store!==false||request.max_output_tokens!==1024||request.model!==liveSuperBotModel()||request.tools?.length!==9)throw Error("contract");
          const res=await usageFetch(fetch, "tools", request.model)("https://api.openai.com/v1/responses",{method:"POST",redirect:"error",cache:"no-store",signal,
            headers:{Authorization:"Bearer "+process.env.OPENAI_API_KEY!.trim(),"Content-Type":"application/json"},body});
          if(!res.ok){if(res.status===401||res.status===429||res.status===403)until=Date.now()+300000;throw Error("provider");}
          return usageJson(res, "tools", request.model);
        },
      });
    const {trace}=result;
    console.info("[astra-web-tools]",{tools:trace.tools,requests:trace.requests,input:trace.inputTokens,output:trace.outputTokens});
    if(!result.ai||!result.codes.length||result.codes.length>5||/desmarcar|No pude completar|necesito el c[oó]digo|lista cambi[oó]/i.test(result.text))return;
    const items=result.codes.map(c=>cards.get(c)!);
    if(items.some(p=>!p)||new Set(result.codes).size!==items.length)return;
    const q=message.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    const codes=q.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/g)??[];
    const alternatives=trace.tools.includes("buscar_alternativas");
    if(!alternatives&&codes.some(c=>!items.some(p=>p.code.toLowerCase()===c)))return;
    if(/compar|diferenc/.test(q)&&(!trace.tools.includes("comparar_productos")||items.length<2))return;
    if(/precio|cuesta|cuanto sale|stock|disponibilidad/.test(q))return;
    const format=(p:Card)=>p.name.replace(/^\([^)]+\)\s*/,"")+" ("+p.code+") · "+p.unitPrice+" por unidad.";
    let text="";
    if(items.length===1&&(fieldFor(q)||genericSpec(q))){
      const p=items[0];if(!trace.tools.includes("consultar_especificaciones"))return;
      const details=p.code==="N1009"&&/\bLE-ST220\b/i.test(p.name)&&p.catalogPhotos?.[0]?.split("?")[0].endsWith("/erp-n1009-8f3d107996b1.webp")&&fieldFor(q)?.[2]==="la potencia"?
        "La luz LED del N1009 es de 80 W y el calefactor alcanza hasta 1200 W. La ficha no indica la potencia del ventilador por separado.":await technicalAnswer(p,q,[]);
      if(!details||/no (?:tengo|puedo|encontr)|sin (?:datos|informaci)/i.test(details))return;
      text="("+p.code+") "+details;
    }else if(items.length>1&&trace.tools.includes("comparar_productos")){
      text=items.map(p=>format(p)+" "+(descriptionFacts(p)[0]||"")).join("\n");
    }else if(/recomiend|presupuesto|alternativ|simil|parecid|barat|economic/.test(q)&&
      (trace.tools.includes("buscar_productos")||alternatives)){
      const ceiling=q.match(/(?:hasta|menos de|maximo|presupuesto(?: de)?)\s*(?:s\/?\.?\s*)?(\d+(?:[.,]\d+)?)/);
      if(ceiling&&items.some(p=>p.unitPriceValue>Number(ceiling[1].replace(",","."))))return;
      if(/barat|economic/.test(q)&&!alternatives)return;
      text=items.length===1?format(items[0]):"¿Cuál prefieres?\n"+items.map((p,i)=>(i+1)+". "+format(p)).join("\n")+"\nResponde con el número de opción.";
    }
    if(!text||text.length>1400||/https?:|@|[<>]|\b(?:yape|plin|deposito|abono|transferencia|tarjeta|pagar|clave|pedido confirmado)\b/i.test(text))return;
    return {text,codes:result.codes,items:items.map(consultSnapshot),input};
  }finally{running--;}
}
export async function verifyWebPlan(tx:Prisma.TransactionClient,plan:NonNullable<Awaited<ReturnType<typeof webToolPlan>>>,input:Inquiry){
  if((("spec" in plan||"local" in plan)?process.env.ASTRA_WEB_TOOLS==="0":!ready())||JSON.stringify(plan.input)!==JSON.stringify(input))return false;
  if(!plan.items.length)return !plan.codes.length && ("spec" in plan||"local" in plan);
  const now=await tx.product.findMany({where:{AND:[salesGuard,buildSellableProductWhere()],id:{in:plan.items.map(p=>p.id)},stockUnits:{gt:0}},
    select:{id:true,code:true,unitPrice:true,stockUnits:true,name:true,brand:true,wholesalePrice:true,wholesaleMinQty:true}});
  return plan.items.every(p=>now.some(c=>p.id===c.id&&p.code===c.code&&p.stock===c.stockUnits&&p.price===Number(c.unitPrice)&&
    p.name===catalogTitle(c).name&&("wholesale" in p?
    (c.wholesalePrice===null?null:Number(c.wholesalePrice))===p.wholesale&&c.wholesaleMinQty===p.minimum:
    p.brand===c.brand)));
}
