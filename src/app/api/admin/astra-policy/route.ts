import { z } from "zod";
import { getMessagingOwnerSession } from "@/lib/auth";
import { channels, policySchema, words } from "@/lib/astra-policy";
import { prisma } from "@/lib/prisma";
import { salesReport } from "@/lib/astra-sales-report";
import { salesChat } from "@/lib/astra-sales-links";
import { planCart, type Cart } from "@/lib/astra-chat-cart";
import { quoteOnly, webQuoteRequest } from "@/lib/web-quote-request";
import { salesPhotos, selectionCards } from "@/lib/astra-sales-photos";
import { WebOrderConflict } from "@/lib/web-order-service";
import {verifiedRule} from "@/lib/astra-training";
import { savePolicy } from "@/lib/astra-policy-store";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { photoDelivery } from "@/lib/astra-photo-delivery";
import { applyPhotoFilter } from "@/lib/astra-sent-photos";
import { photoIntent } from "@/lib/astra-photo-request";
import { cleanText, draftServices, type Turn } from "@/lib/whatsapp-draft";
import { prepareDraft } from "@/lib/astra-decision";
import { resolveSales } from "@/lib/astra-sales-resolution";

const common = { channel: z.enum(channels), config: policySchema };
const schema = z.discriminatedUnion("action", [
  z.object({action:z.literal("stats"),channel:z.enum(channels),days:z.enum(["7","30"])}).strict(),
  z.object({action:z.literal("products"),channel:z.enum(channels),query:z.string().trim().min(2).max(60)}).strict(),
  z.object({ ...common, action: z.literal("save"), revision: z.number().int().min(0).max(2147483646) }).strict(),
  z.object({ ...common, action: z.literal("test"), message: z.string().trim().min(1).max(600),
    history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(600) }).strict()).max(12),
  }).strict(),
]);
const limiter = createSuperBotRateLimiter({ perClientLimit: 20, globalLimit: 80 });
const json = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  const session = await getMessagingOwnerSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase() ||
    !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "No autorizado." }, 403);
  }
  if (!limiter.check(session.userId).allowed) return json({ error: "Espera un momento antes de repetir la operación." }, 429);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Revisa los campos del formulario. " + parsed.error.issues[0].message }, 400);
  const data = parsed.data;
  const { channel } = data;
  try {
    if(data.action==="stats"){
      const now=new Date();
      const start=new Date(+now-5*3600000);
      start.setUTCHours(5,0,0,0);
      start.setUTCDate(start.getUTCDate()+1-Number(data.days));
      const where={channel,createdAt:{gte:start,lte:now}};
      const [report,states,cases,converted]=await Promise.all([
        salesReport(prisma,data.days,1,"",now,channel),
        prisma.astraDispatch.groupBy({by:["state"],where,_count:true}),
        prisma.astraDispatch.findMany({where:{...where,state:{in:["review","unknown","partial"]}},orderBy:{createdAt:"desc"},take:10,select:{conversationId:true,state:true,createdAt:true}}),
        prisma.order.count({where:{currencySymbol:"PEN",isTest:false,createdAt:where.createdAt,status:{in:["PAID","SHIPPED","DELIVERED"]},astraSale:{is:{channel,confirmedAt:{not:null},settlementKey:{not:null}}}}})
      ]);
      return json({stats:report.stats,received:report.received,converted,waiting:report.waiting,amount:report.amount,closed:report.closed,
        states:Object.fromEntries(states.map(x=>[x.state,x._count])),cases:cases.map(c=>({href:salesChat({channel,conversationId:c.conversationId}).href,state:c.state,date:c.createdAt}))});
    }
    if(data.action==="products"){
      const contains={contains:data.query,mode:"insensitive" as const};
      const items=await prisma.product.findMany({where:{isVisible:true,stockUnits:{gt:0},unitPrice:{gt:1},OR:[{code:contains},{name:contains}]},
        orderBy:{code:"asc"},take:12,select:{code:true,name:true,stockUnits:true,unitPrice:true}});
      return json({items});
    }
    const {config}=data;
    if(config.rules.some(r=>r.automatic&&!verifiedRule({...config,enabled:true},r.phrase)))
      return json({error:"La frase automática debe ser una consulta comercial válida y tener prioridad."},400);
    if (data.action === "save") {
      const codes=Array.from(new Set(config.training?.campaigns.filter(c=>c.enabled).flatMap(c=>c.codes)));
      if(codes.length){
        const available=await prisma.product.findMany({where:{isVisible:true,code:{in:codes}},select:{code:true}});
        const missing=codes.filter(code=>!available.some(r=>r.code===code));
        if(missing.length)return json({error:"Revisa los códigos que ya no están visibles en la campaña. "+missing.join(", ")},400);
      }
      const saved = await savePolicy(channel, config, data.revision, session.userId);
      return saved ? json({ saved }) : json({ error: "Se guardó otra versión. Recarga la página para revisar los cambios." }, 409);
    }
    if (!config.enabled || !await draftServices.enabled()) return json({ error: "Las sugerencias están en pausa." }, 503);
    const message = cleanText(data.message);
    const recentMessages = data.history.slice(Math.max(0, data.history.length - config.history))
      .map(item => ({ role: item.role, text: cleanText(item.text) }));
    const turns = [...recentMessages, { role: "user", text: message }].reverse().map((item, i): Turn => ({
      id: String(i), content: item.text, createdAt: new Date(Date.now() - i * 1000), status: "sent",
      messageType: "TEXT", senderType: item.role === "user" ? "CUSTOMER" : "AGENT",
      direction: item.role === "user" ? "INBOUND" : "OUTBOUND", astraReply: item.role === "assistant",
    }));
    // Only replay customer text through the read-only planner. Never trust a cart from the browser.
    if((channel!=="WEB" || (config.interpretNames && config.history)) &&
       !config.rules.some(r=>(" "+words(message)+" ").includes(" "+words(r.phrase)+" "))){
      let cart:Cart={};
      try {
        const inputs=[...recentMessages.filter(m=>m.role==="user").map(m=>m.text),message];
        for(const [index,input] of inputs.entries()){
          const previous=cart;
          const request=channel==="WEB" && !previous.webOrder && !previous.box && !previous.technicalChoice &&
            !previous.detailChoice && !previous.cameraChoice && config.training?.behavior?.clarification!=="review"
            ? webQuoteRequest([input]) : undefined;
          const answer=(request && await quoteOnly(prisma,request,"SIMULACION",previous,config)) ??
            await planCart(prisma,channel,input,"SIMULACION",previous,[],config);
          cart=answer?.cart??{};
          if(index===inputs.length-1 && answer && answer.kind!=="pay" && answer.text.trim()){
            // Preserve the verified resolver for ordinary questions, media and
            // unqualified greetings that have no commercial state in Web.
            if(channel==="WEB" && !cart.choices?.length && !cart.webOrder && !previous.choices?.length &&
                !previous.webOrder && !cart.technicalChoice && !request?.clarification && !request?.watts &&
                !["technical","carton"].includes(answer.kind)) break;
            const photos=config.images && config.matchPhoto ? await salesPhotos(answer,input,previous) : [];
            const cards=selectionCards(answer,photos);
            const products=cards.length ? cards.map(({code,text,photo})=>({
              code,name:code,price:text.match(/S\/ [\d,.]+/)?.[0]??"",caption:text,photo:photo?.url??null,
            })) : photos.map(({code,url})=>({code,name:code,price:"",photo:url}));
            return json({text:answer.text,evidence:{writer:"Simulador local",reason:"Carrito · "+answer.kind,
              products,comparison:!!cards.length,quotedPhotos:!!photos.length,history:recentMessages.length}});
          }
        }
      } catch(e){if(!(e instanceof WebOrderConflict))throw e;}
    }
    const verified = await resolveSales(channel, "simulator", turns, config);
    const result = verified ?? await prepareDraft({ channel, message, recentMessages }, draftServices, config);
    if (result.status !== 200) return json(result, result.status);
    const evidence = applyPhotoFilter({ ...result.evidence, photoIntent: result.evidence.photoIntent ?? photoIntent(message) });
    return json({ status: 200, ...photoDelivery(result.text, evidence, config) }, 200);
  } catch {
    return json({ error: "No se completó la operación. Vuelve a intentarlo." }, 503);
  }
}
