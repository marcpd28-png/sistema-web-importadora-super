import {prisma} from "./prisma";
import {reuseWarning,type Inspection} from "./receipt-reuse";
import {receiptAge} from "./receipt-vision";
import {auditReceipt,receiptBytes} from "./astra-receipt-ocr";
import {receiptKey} from "./astra-collection";

// Outside collectProof's ten-minute matching window. No attribution, payment
// state, conversation, outbound message or bank movement is created here.
export async function findUnassignedWebReceipts(from:Date,now=new Date(),read:(bytes:Buffer,pdf:boolean)=>Promise<Inspection|null>=auditReceipt){
  const range={gte:from,lt:new Date(+now-11*60000)};
  const stats={examined:0,added:0,unavailable:0};
  const ongoing={OR:[{status:null},{status:{notIn:["deleted","failed"]}}]};
  const photos=await prisma.chatMessage.findMany({
    where:{...ongoing,createdAt:range,id:{startsWith:"shop:photo-"},messageType:"IMAGE",senderType:"CUSTOMER",
      direction:"INBOUND",conversation:{channel:"WEB",contact:{OR:[{externalId:null},{NOT:{externalId:{startsWith:"SIMULATOR:"}}}]}}},
    select:{id:true,conversationId:true,createdAt:true},orderBy:{createdAt:"desc"},take:200
  });
  for(const m of photos){
    const chat={channel:"WEB",conversationId:m.conversationId};
    const source={...chat,messageId:m.id,attachmentId:"",kind:"IMAGE"};
    if(await prisma.astraProof.findFirst({where:{...chat,messageId:m.id},select:{id:true}}))continue;
    if(await prisma.astraSale.findFirst({where:chat,select:{orderId:true}}))continue;
    const context=await prisma.chatMessage.findFirst({where:{conversationId:m.conversationId,
      createdAt:{gte:new Date(+m.createdAt-86400000),lte:new Date(Math.min(+now,+m.createdAt+86400000))},
      AND:[ongoing,{OR:["yape","plin","transferencia","comprobante","pagué","pague","depósito","deposito","abono","voucher","transferí"]
        .map(word=>({content:{contains:word,mode:"insensitive" as const}}))}]},select:{id:true}});
    if(!context)continue;
    stats.examined++;
    try{
      const bytes=await receiptBytes(source);
      if(!bytes){stats.unavailable++;continue}
      const match=await read(bytes,false);
      if(!match)continue;
      const file = {...source,orderId:null,id:receiptKey("WEB",m.conversationId,m.id,""),receivedAt:m.createdAt};
      const record=await prisma.$transaction(async tx=>{
        const repeat = await reuseWarning(tx,file,match);
        const warning = repeat ?? match.details.warning ?? (match.details.crossChecked ? receiptAge(match,m.createdAt) : undefined);
        return tx.astraProof.createMany({skipDuplicates:true,data:[{
          ...file,inspectedAt:new Date(),detectedMethod:warning?null:match.method,
          receiptDetails:{...match.details,...match.keys,...(warning && {warning}),...(repeat && {duplicate:true})}
        }]});
      });
      stats.added+=record.count;
    }catch{stats.unavailable++}
  }
  return stats;
}

