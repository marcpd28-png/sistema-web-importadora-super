// Run via stdin at the active release. No identifiers, message bodies or media in logs.
const log=(name,data)=>process.stdout.write("DESK "+name+" "+JSON.stringify(data)+"\n");
const {prisma:db}=require("./src/lib/prisma.ts");
const {realOrders}=require("./src/lib/order-scope.ts");
const {reviewQueue}=require("./src/lib/astra-payment-review.ts");
const {deskSignals}=require("./src/lib/desk-priority.ts");
const {summarize,salesCue}=require("./src/lib/sales-brief.ts");
const {paymentNotice}=require("./src/lib/astra-wallet.ts");
const {readReceipt}=require("./src/lib/astra-receipt-ocr.ts");
const {downloadIncoming}=require("./src/lib/astra-media-files.ts");
const {socialConversationHistory}=require("./src/lib/social-inbox-history.ts");
const end=new Date(),from=new Date(+end-30*86400000),range={gte:from,lte:end};
const count=(stats,k)=>{stats[k]=(stats[k]||0)+1};
const method=v=>({yape:"yape",plin:"plin",transferencia:"transfer",deposito:"deposit",depósito:"deposit",bcp:"bank",interbank:"bank",bbva:"bank",banco_nacion:"bank"})[String(v).toLowerCase()]||"unknown";
async function inspect(f){
  if(f.channel==="WEB"){
    const id=f.messageId.match(/^shop:(photo-[a-f0-9]{64}):0$/)?.[1];
    if(!id||f.attachmentId||!await db.chatMessage.findFirst({where:{conversationId:f.conversationId,id:f.messageId,messageType:"IMAGE",direction:"INBOUND",senderType:"CUSTOMER",OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},select:{id:true}}))throw Error();
    return readReceipt(await require("./src/lib/web-voice.ts").webPhoto(id));
  }
  const bytes=await downloadIncoming({channel:f.channel,conversationId:f.conversationId,source:{id:f.messageId,media:{kind:f.kind==="PDF"?"document":"image",id:f.attachmentId||f.messageId}}});
  return readReceipt(bytes,f.kind==="PDF");
}
async function audit(){
  log("range",{from,end});
  for(const channel of ["WEB","WHATSAPP","MESSENGER"]){
    const stats={},proofs={},priority={};
    const signals=await deskSignals(channel);
    const sales=await db.astraSale.findMany({where:{channel,order:realOrders,OR:[{createdAt:range},{paymentReportedAt:range},{proofs:{some:{receivedAt:range}}}]},
      select:{conversationId:true,orderId:true,paymentReportedAt:true,reportedMethod:true,confirmedAt:true,order:{select:{status:true,total:true,paymentMethod:true}}}});
    const review=await db.astraSale.findMany({where:{channel,order:reviewQueue},select:{conversationId:true,reportedMethod:true,proofs:{select:{detectedMethod:true}}}});
    const key=new Set(sales.map(s=>s.conversationId));
    for(const s of review){
      count(priority,"queue");
      if(signals.get(s.conversationId)?.rank!==1)count(priority,"unprioritized");
      if(!s.proofs.length)count(priority,"noFile");
      count(priority,"reported_"+method(s.reportedMethod));
      count(priority,"detected_"+method(s.proofs.find(p=>p.detectedMethod)?.detectedMethod));
    }
    for(const s of sales){
      count(priority,"orders");
      if(s.confirmedAt)count(priority,"confirmed_"+method(s.order.paymentMethod));
      if(s.paymentReportedAt)count(priority,"notice");
    }
    log(channel+"_priority",priority);
    const files=await db.astraProof.findMany({where:{channel,receivedAt:range,OR:[{orderId:null},{sale:{order:realOrders}}]},orderBy:{receivedAt:"desc"}});
    const linked=new Map(sales.map(s=>[s.orderId,s]));
    const chatProofs=new Set();
    for(const f of files){
      const sale=linked.get(f.orderId);
      chatProofs.add(f.conversationId);
      if(!sale)count(proofs,"unlinked");
      count(proofs,"files"); count(proofs,"original_"+method(f.detectedMethod));
      if(!f.inspectedAt)count(proofs,"unread");
      if(f.kind==="PDF")count(proofs,"pdf");
      let evidence;
      try{evidence=await inspect(f)}catch{count(proofs,"unavailable");continue}
      count(proofs,"read_"+method(evidence?.method));
      if(!evidence)continue;
      const detected=method(evidence.method),reported=method(sale?.reportedMethod);
      if(sale?.confirmedAt){
        const confirmed=method(sale.order.paymentMethod);
        count(proofs,"vs_confirmed_"+confirmed+"_"+detected);
      }
      if(reported!=="unknown")count(proofs,"vs_statement_"+reported+"_"+detected);
      if(sale&&evidence.details.amountCents!=null)count(proofs,Math.round(Number(sale.order.total)*100)===evidence.details.amountCents?"amountMatch":"amountDiff");
      if(evidence.details.operation)count(proofs,"operation");
      if(evidence.details.store)count(proofs,"store");
    }
    log(channel+"_proofs",{...proofs,chats:chatProofs.size});

    function check(id,turns){
      const b=signals.get(id);
      const incoming=turns.filter(t=>t.incoming);
      if(!incoming.length){count(stats,"noCustomerText");return}
      count(stats,"examined");
      const result=summarize(turns,b);
      if(!result.lines.length)count(stats,"emptySummary");
      if(result.lines.some(([label])=>label==="Cliente"))count(stats,"summaryCustomer");
      if(result.lines.some(([label])=>label==="Siguiente paso"))count(stats,"nextStep");
      if(result.lines.some(([label])=>label==="Productos"))count(stats,"products");
      const last=turns.at(-1);
      const cue=salesCue(b,last?.incoming?last.text:"");
      if(cue)count(stats,"rank"+cue.rank);
      if(cue?.label==="Verificar abono"&&!review.some(s=>s.conversationId===id))count(stats,"staleReview");
      if(b?.task?.includes("shipping")&&!result.lines.some(([,s])=>/envío/i.test(s)))count(stats,"missingShipping");
      if(incoming.some(t=>paymentNotice(t.text))&&!chatProofs.has(id))count(stats,"noticeNoProof");
      if(last.incoming&&!cue&&/\b(?:me lo llevo|quiero comprar|quiero pedir|quiero llevar|quiero [1-9]|[1-9]\d? unidades|como pago|c[oó]mo (?:te |les |se )?pago|me interesa comprar|p[aá]same (?:el |tu )?qr|donde pago|me das tu yape)\b/i.test(last.text)&&!/\b(no|cancelar|devuelv|reclamo)\b/i.test(last.text))count(stats,"buyNoPriority");
      if(!cue&&/\b(s[ií]|ok|dale|claro|listo|correcto)\b/i.test(last.text)&&last.incoming&&last.text.length<13&&/pedido|pagar|confirm|cu[aá]ntas|separo|reserv/i.test(turns.at(-2)?.text||""))count(stats,"shortYes");
    }
    if(channel==="MESSENGER"){
      const list=await db.socialAdvisorQueue.findMany({where:{channel:"messenger",lastActivityAt:range},select:{conversationId:true,preview:true,needsReply:true},orderBy:{lastActivityAt:"desc"}});
      stats.active=list.length;
      const targets=new Set([...key,...chatProofs,...review.map(s=>s.conversationId)]);
      for(const row of list){
        const cue=salesCue(signals.get(row.conversationId),row.needsReply?row.preview:"");
        if(cue)count(stats,"priorityPreview");
        if(paymentNotice(row.preview)||cue||targets.size<80)targets.add(row.conversationId);
      }
      for(const id of targets){
        try{
          const page=await socialConversationHistory("messenger",id);
          const turns=page.data.filter(m=>+new Date(m.createdAt)>=+from&&+new Date(m.createdAt)<=+end&&m.text&&!m.deletedAt&&!m.sendError&&!m.systemEvent)
            .sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)).slice(-35).map(m=>({text:m.text,incoming:m.messageType==="incoming"}));
          check(id,turns);
        }catch{count(stats,"historyUnavailable")}
        await new Promise(done=>setTimeout(done,150));
      }
    }else{
      const list=await db.conversation.findMany({where:{channel,lastMessageAt:range,contact:{OR:[{externalId:null},{NOT:{externalId:{startsWith:"SIMULATOR:"}}}]}},select:{id:true}});
      stats.active=list.length;
      for(let i=0;i<list.length;i+=120){
        const ids=list.slice(i,i+120).map(c=>c.id);
        const messages=await db.$queryRaw`SELECT c.id,m.content AS text,m."senderType"='CUSTOMER' AS incoming FROM "Conversation" c
          CROSS JOIN LATERAL (SELECT content,"senderType","createdAt",id FROM "ChatMessage" WHERE "conversationId"=c.id AND "messageType"='TEXT' AND COALESCE(status,'') NOT IN ('failed','deleted')
            AND "createdAt">=${from} AND "createdAt"<=${end} ORDER BY "createdAt" DESC,id DESC LIMIT 35) m
          WHERE c.id=ANY(${ids}::text[]) ORDER BY c.id,m."createdAt",m.id`;
        for(const id of ids)check(id,messages.filter(m=>m.id===id));
      }
    }
    log(channel+"_summary",stats);
  }
}
audit().catch(e=>{log("failure",{code:/^P\d{4}$/.test(e.code)?e.code:"audit"});process.exitCode=1}).finally(()=>db.$disconnect());
