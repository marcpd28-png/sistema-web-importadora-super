import { proofFiles } from "./astra-collection";
import {prisma} from "./prisma";
import type {Prisma} from "@prisma/client";
import type {SalesBrief} from "./sales-brief";
import {paymentEvidence} from "./payment-evidence";
import {realOrders} from "./order-scope";

// Resolve commercial signals once per page, before pagination. Never return an
// entry to the client without intersecting it with the authorized inbox.
export async function deskSignals(channel:string){
  const since=new Date(Date.now()-7*86400000);
  const [sales,tasks]=await Promise.all([
    prisma.astraSale.findMany({where:{channel,confirmedAt:null,settlementKey:null,
      order:{...realOrders,status:"PENDING",currencySymbol:"PEN"},
      OR:[{createdAt:{gte:since}},{paymentReportedAt:{not:null}}]},
      select:{orderId:true,conversationId:true,paymentReportedAt:true,reportedMethod:true,
        proofs:{where:proofFiles,select:{detectedMethod:true,receiptDetails:true}},
        order:{select:{orderNumber:true,total:true,items:{select:{quantity:true,code:true,name:true},orderBy:{id:"asc"},take:4}}}},
      orderBy:{createdAt:"desc"}}),
    prisma.astraHandoff.findMany({where:{channel,closedAt:null,shippingCents:null,
      kind:{in:["shipping","pickup_shipping","carton","technical"]},
      OR:[{orderId:null},{sale:{order:{...realOrders,status:"PENDING"}}}]},
      select:{orderId:true,conversationId:true,kind:true,destination:true},orderBy:{createdAt:"desc"}})
  ]);
  const signals=new Map<string,SalesBrief>();
  const selected=new Map<string,string>();
  for(const sale of sales){
    const id=sale.conversationId, current=signals.get(id);
    const rank=sale.paymentReportedAt?1:3;
    const items=sale.order.items;
    const detail=items.slice(0,3).map(i=>i.quantity+" × "+i.name.slice(0,58)+" ("+i.code+")").join(" · ")+(items.length>3?" y más":"");
    const evidence=paymentEvidence(sale);
    if(!current||current.rank>rank){
      selected.set(id,sale.orderId);
      signals.set(id,{rank,order:sale.order.orderNumber,items:detail,
        evidence:sale.proofs.length?evidence.key==="conflict"?evidence.source:
          evidence.key!=="unknown"?evidence.label+" · Por verificar":"Medio sin identificar":
          sale.paymentReportedAt?"Solo aviso, sin archivo":undefined,
        conflict:evidence.key==="conflict",total:Number(sale.order.total).toFixed(2),reported:sale.reportedMethod,multiple:!!current});
    }
    else current.multiple=true;
  }
  for(const task of tasks){
    const current=signals.get(task.conversationId);
    if(current&&task.orderId&&selected.has(task.conversationId)&&selected.get(task.conversationId)!==task.orderId){
      current.otherTask=true;
      continue;
    }
    if(current?.task)continue;
    signals.set(task.conversationId,{...current,rank:Math.min(current?.rank??5,task.kind==="technical"?4:2),
      task:task.kind,destination:task.destination?.slice(0,90)});
  }
  return signals;
}

// Share simultaneous polls. No cached ownership or authorization decisions.
const polls=new Map<string,ReturnType<typeof deskSignals>>();
export function inboxSignals(channel:string){
  const running=polls.get(channel);
  if(running)return running;
  const pending=deskSignals(channel).finally(()=>polls.delete(channel));
  polls.set(channel,pending);
  return pending;
}

export async function salesPage(where:Prisma.ConversationWhereInput,skip:number,take:number,signals:Map<string,SalesBrief>){
  const include={contact:true,assignedUser:{select:{id:true,name:true,email:true}}};
  const orderBy:Prisma.ConversationOrderByWithRelationInput[]=[{lastMessageAt:"desc"},{id:"desc"}];
  const ids=[...signals.keys()];
  const pinned=ids.length?await prisma.conversation.findMany({
    where:{AND:[where,{id:{in:ids},status:{not:"CERRADO"}}]},select:{id:true},orderBy
  }):[];
  const ranked=pinned.map(x=>x.id).sort((a,b)=>signals.get(a)!.rank-signals.get(b)!.rank);
  const selected=ranked.slice(skip,skip+take);
  const [top,rest]=await Promise.all([
    selected.length?prisma.conversation.findMany({where:{AND:[where,{id:{in:selected}}]},include}):[],
    selected.length<take?prisma.conversation.findMany({where:ranked.length?{AND:[where,{id:{notIn:ranked}}]}:where,
      orderBy,include,skip:Math.max(0,skip-ranked.length),take:take-selected.length}):[]
  ]);
  return [...top.sort((a,b)=>selected.indexOf(a.id)-selected.indexOf(b.id)),...rest];
}
