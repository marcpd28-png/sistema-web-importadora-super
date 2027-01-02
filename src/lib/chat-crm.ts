import { proofFiles } from "./astra-collection";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { advisorConversationScope } from "./conversation-assignment";
import { inboxCase } from "./after-sales-card";
import { ownsPaymentChat, paymentChannel } from "./advisor-payment";

export const crmChat=z.object({channel:paymentChannel,conversationId:z.string().regex(/^[\w-]{1,128}$/)});
type Chat=z.infer<typeof crmChat>;
type Actor={userId:string;role:string};
type Tx=Prisma.TransactionClient;

async function permitted(tx:Tx,a:Actor,c:Chat) {
  if(a.role==="ADMIN")return true;
  if(a.role!=="ASESOR")return false;
  if(c.channel==="MESSENGER")return ownsPaymentChat(tx,c.channel,c.conversationId,a.userId);
  const chat=await tx.conversation.findFirst({where:{id:c.conversationId,channel:c.channel,AND:[advisorConversationScope(a.userId)]},select:{contact:{select:{externalId:true}}}});
  return !!chat&&!chat.contact.externalId?.startsWith("SIMULATOR:");
}

export async function readCrm(db:PrismaClient,a:Actor,chat?:Chat){
  if(!["ADMIN","ASESOR"].includes(a.role))throw Error("access");
  const admin=a.role==="ADMIN";
  const since=new Date(Date.now()-90*86400000);
  return db.$transaction(async tx=>{
    if(chat && !await permitted(tx,a,chat))throw Error("access");
    const sales=await tx.astraSale.findMany({
      where:{...chat,order:{isTest:false,currencySymbol:"PEN"},...(!chat?{OR:[
        {order:{status:{in:["PENDING","PAID","SHIPPED"]}}},{createdAt:{gte:since}}
      ]}:{})},
      select:{channel:true,conversationId:true,createdAt:true,shippingCents:true,paymentReportedAt:true,
        handoff:{select:{destination:true,kind:true,closedAt:true,shippingCents:true}},
        proofs:{where:proofFiles,take:1,select:{id:true}},
        order:{select:{id:true,orderNumber:true,customerName:true,customerPhone:true,customerAddress:true,
          customerDocumentType:true,customerDocumentNumber:true,
          deliveryType:true,total:true,status:true,updatedAt:true,
          items:{select:{name:true,code:true,quantity:true}}}}}
    });
    const cases=chat && chat.channel!=="WEB"?[]:await tx.chatMessage.findMany({
      where:{conversationId:chat?.conversationId,conversation:{channel:"WEB",...(!admin?advisorConversationScope(a.userId):{})},
        direction:"INBOUND",senderType:"CUSTOMER",externalMessageId:{startsWith:"shop:case-"},OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},
      select:{id:true,conversationId:true,senderType:true,externalMessageId:true,content:true,createdAt:true}});
    const ids=[...new Set([...sales.map(x=>x.conversationId),...cases.map(x=>x.conversationId)])];
    const direct=await tx.conversation.findMany({where:{id:{in:ids},channel:{in:["WEB","WHATSAPP"]},...(!admin?advisorConversationScope(a.userId):{})},
      select:{id:true,channel:true,contact:{select:{name:true,phone:true,externalId:true}},assignedUserId:true,assignedUser:{select:{name:true}}}});
    const social=await tx.socialAdvisorQueue.findMany({where:{channel:"messenger",conversationId:{in:ids},...(!admin?{advisorId:a.userId}:{})},
      select:{conversationId:true,name:true,advisorId:true,advisor:{select:{name:true}}}});
    const people=new Map(direct.filter(x=>!x.contact.externalId?.startsWith("SIMULATOR:")).map(x=>[x.channel+":"+x.id,{name:x.contact.name,phone:x.contact.phone,owner:x.assignedUser?.name,mine:x.assignedUserId===a.userId}]));
    for(const x of social)people.set("MESSENGER:"+x.conversationId,{name:x.name,phone:null,owner:x.advisor?.name,mine:x.advisorId===a.userId});
    const profile=(channel:string,id:string)=>{
      const p=people.get(channel+":"+id);
      if(!p&&!admin)return;
      return {channel,conversationId:id,client:p?.name||"Cliente",owner:p?.owner||"Sin asignar",mine:admin||!!p?.mine,
        href:(admin?"/admin":"/asesor")+"/mensajes/"+channel.toLowerCase()+"?chat="+encodeURIComponent(id)};
    };
    const orders=sales.flatMap(s=>{
      const p=profile(s.channel,s.conversationId),o=s.order,h=s.handoff;
      if(!p||!paymentChannel.safeParse(s.channel).success)return [];
      const quote=h?.kind==="shipping" && h.shippingCents===null && !h.closedAt;
      const change=h?.kind==="pickup_shipping"&&!h.closedAt;
      const shipping=o.deliveryType==="DELIVERY";
      const stage=o.status==="PENDING" ? quote?"shipping":s.paymentReportedAt?"verify":change?"shipping":"pay":
        o.status==="PAID"?change?"shipping":"prepare":o.status==="SHIPPED"?"sent":"history";
      const action=quote?"Cotizar envío":stage==="verify"?(s.proofs.length?"Verificar abono":"Revisar aviso sin archivo"):
        stage==="shipping"?"Coordinar cambio a envío":stage==="pay"?"Coordinar pago":
        stage==="prepare"?(shipping?"Preparar despacho":"Preparar recojo"):stage==="sent"?"Confirmar entrega":
        o.status==="DELIVERED"?"Entregado":o.status==="CANCELED"?"Cancelado":"Pago fallido";
      return [{...p,id:o.id,number:o.orderNumber||"Pedido",stage,action,at:+s.createdAt,
        total:Number(o.total).toFixed(2),quote,paid:["PAID","SHIPPED","DELIVERED"].includes(o.status),
        delivery:change?"Cambio a envío":shipping?"Envío":"Recojo",destination:h?.destination,
        freight:s.shippingCents,notice:!!s.paymentReportedAt,items:o.items,
        dni:chat&&p.mine&&o.customerDocumentType==="DNI"&&o.customerAddress?.startsWith("Shalom · ") ? o.customerDocumentNumber : null,
        name:p.mine?o.customerName:p.client,phone:p.mine?o.customerPhone:"",address:p.mine?o.customerAddress||"":"",version:o.updatedAt.toISOString(),
        editable:!!chat&&p.mine&&["PENDING","PAID"].includes(o.status)}];
    });
    const states=await tx.advisorTool.findMany({where:{kind:"crm-case",id:{in:cases.map(c=>"crm-case:"+c.id)}}});
    const tickets=cases.flatMap(c=>{
      const info=inboxCase(c),p=profile("WEB",c.conversationId);
      if(!info||!p)return [];
      const state=states.find(x=>x.id==="crm-case:"+c.id);
      return [{...p,id:c.id,at:+c.createdAt,number:info.number,stage:state?.label==="Resuelto"?"history":"service",
        action:state?.label||"Revisar solicitud",note:state?.body||"",info}];
    });
    return {orders,tickets};
  },{isolationLevel:"RepeatableRead"});
}

const phone=z.string().trim().transform(s=>s.replace(/[ ()-]/g,"")).refine(s=>!s||/^(?:\+?51)?9\d{8}$/.test(s));
const mutation=z.discriminatedUnion("kind",[
  crmChat.extend({kind:z.literal("buyer"),id:z.string().min(1),version:z.string().datetime(),name:z.string().trim().min(2).max(180),phone,address:z.string().trim().max(350)}),
  crmChat.extend({kind:z.literal("case"),id:z.string().min(1),stage:z.enum(["En revisión","Esperando al cliente","Evaluación técnica","Resuelto"]),body:z.string().trim().min(3).max(600),previous:z.string(),previousNote:z.string()}),
  crmChat.extend({kind:z.literal("note"),body:z.string().trim().max(4000),previous:z.string().max(4000)})
]);
export const noteKey=(a:Actor,c:Chat)=>"chat-note:"+a.userId+":"+c.channel+":"+c.conversationId;
export async function readNote(db:PrismaClient,a:Actor,c:Chat){
  return db.$transaction(async tx=>{
    if(!await permitted(tx,a,c))throw Error("access");
    return (await tx.advisorTool.findFirst({where:{id:noteKey(a,c),ownerId:a.userId,kind:"note"}}))?.body||"";
  });
}
export async function writeCrm(db:PrismaClient,a:Actor,data:unknown){
  const parsed=mutation.safeParse(data);
  if(!parsed.success)return "Revisa los datos. Para celulares peruanos usa 9 dígitos.";
  const v=parsed.data;
  const conflict="Los datos cambiaron. Vuelve a abrir la ficha antes de guardar.";
  const denied="Revisa la asignación del chat.";
  return db.$transaction(async tx=>{
    const {conversationId,channel}=v;
    if(v.kind==="buyer")await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${v.id} FOR UPDATE`;
    if(!await permitted(tx,a,v))return denied;
    if(v.kind==="note"){
      const id=noteKey(a,v);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id},0))`;
      const old=await tx.advisorTool.findUnique({where:{id}});
      if((old?.body||"")!==v.previous)return conflict;
      await tx.advisorTool.upsert({where:{id},create:{id,ownerId:a.userId,kind:"note",label:"Nota privada",conversationId,channel,body:v.body},update:{body:v.body}});
      return null;
    }
    if(a.role!=="ADMIN"&&!await ownsPaymentChat(tx,channel,conversationId,a.userId,true))return denied;
    if(v.kind==="case"){
      const msg=await tx.chatMessage.findFirst({where:{id:v.id,conversationId,direction:"INBOUND",conversation:{channel:"WEB"}}});
      if(channel!=="WEB"||!msg||!inboxCase(msg)||msg.status==="deleted")return denied;
      const id="crm-case:"+v.id;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id},0))`;
      const old=await tx.advisorTool.findUnique({where:{id}});
      if((old?.label||"Revisar solicitud")!==v.previous||(old?.body||"")!==v.previousNote)return conflict;
      const state={label:v.stage,body:v.body,ownerId:a.userId};
      await tx.advisorTool.upsert({where:{id},create:{id,kind:"crm-case",channel,conversationId,...state},update:state});
      return null;
    }
    const order=await tx.order.findFirst({where:{id:v.id,isTest:false,status:{in:["PENDING","PAID"]},astraSale:{channel,conversationId}}});
    if(!order||order.updatedAt.toISOString()!==v.version)return conflict;
    if((order.customerPhone&&!v.phone)||(order.customerAddress&&!v.address))return "Conserva el contacto y la dirección existentes.";
    await tx.order.update({where:{id:v.id},data:{customerName:v.name,customerPhone:v.phone,customerAddress:v.address||null}});
    await tx.orderReview.create({data:{orderId:v.id,actorId:a.userId,action:"NOTE",previousStatus:order.status,nextStatus:order.status,note:"Datos de entrega actualizados desde la ficha del chat."}});
    return null;
  });
}
