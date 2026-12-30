// One-time, additive reread. Only evidence from the exact linked file can be added.
// Never touch a payment report, amount, settlement, attribution, proof link or order status.
import {prisma} from "../src/lib/prisma";
import {reviewQueue} from "../src/lib/astra-payment-review";
import {receiptAge} from "../src/lib/receipt-vision";
import {reuseWarning} from "../src/lib/receipt-reuse";
import {auditReceipt,receiptBytes} from "../src/lib/astra-receipt-ocr";
import {fieldsSchema} from "../src/lib/receipt-fields";
import {receiptKey} from "../src/lib/astra-collection";
import {findUnassignedWebReceipts} from "../src/lib/web-unassigned-receipts";

async function run(){
  const now=Date.now();
  const proofs=await prisma.astraProof.findMany({
    where:{sale:{order:reviewQueue},receivedAt:{gte:new Date(now-30*86400000),lt:new Date(now-60000)},
      kind:{in:["IMAGE","PDF"]}},include:{sale:{select:{conversationId:true,channel:true,order:{select:{createdAt:true}}}}}
  });
  const stats={files:proofs.length,added:0,unreadable:0,conflicts:0,unavailable:0};
  for(const f of proofs){
    if(!f.orderId||f.sale?.channel!==f.channel||f.sale.conversationId!==f.conversationId||
      f.id!==receiptKey(f.channel,f.conversationId,f.messageId,f.attachmentId))continue;
    try{
      const bytes=await receiptBytes(f);
      if(!bytes){stats.unavailable++;continue}
      const scan=await auditReceipt(bytes,f.kind==="PDF");
      if(!scan || scan.details.warning || receiptAge(scan,f.receivedAt,f.sale.order.createdAt)){stats.unreadable++;continue}
      if(f.detectedMethod&&f.detectedMethod!==scan.method){stats.conflicts++;continue}
      const current=fieldsSchema.safeParse(f.receiptDetails);
      if(f.receiptDetails&&!current.success)continue;
      if(current.data?.warning || current.data?.duplicate || current.data?.conflict)continue;
      const details={...scan.details,...scan.keys};
      if(current.success){
        const previous=current.data;
        if(previous.amountCents&&details.amountCents&&previous.amountCents!==details.amountCents||
          previous.operation&&details.operation&&previous.operation!==details.operation){stats.conflicts++;continue}
        details.amountCents=previous.amountCents??details.amountCents;
        details.operation=previous.operation??details.operation;
        details.date=previous.date??details.date;
        details.bank=previous.bank??details.bank;
        details.time=previous.time??details.time;
        details.store=previous.store||details.store;
        if(f.detectedMethod&&JSON.stringify(previous)===JSON.stringify(details))continue;
      }
      const changed=await prisma.$transaction(async tx=>{
        if(await reuseWarning(tx,f,scan))return {count:0};
        return tx.astraProof.updateMany({
        where:{id:f.id,orderId:f.orderId,channel:f.channel,conversationId:f.conversationId,messageId:f.messageId,
          attachmentId:f.attachmentId,inspectedAt:f.inspectedAt,detectedMethod:f.detectedMethod,sale:{order:reviewQueue}},
        data:{detectedMethod:scan.method,receiptDetails:details,inspectedAt:new Date()}
        });
      });
      stats.added+=changed.count;
    }catch{stats.unavailable++}
  }
  console.log("DESK recheck",JSON.stringify(stats));
  console.log("DESK unassigned",JSON.stringify(await findUnassignedWebReceipts(new Date(now-30*86400000))));
}
run().catch(()=>{console.error("Receipt recheck unavailable");process.exitCode=1}).finally(()=>prisma.$disconnect());
