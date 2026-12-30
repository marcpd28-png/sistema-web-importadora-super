// Run via stdin at the active release. No identifiers, message bodies or media in logs.
const log=(name,data)=>process.stdout.write("DESK "+name+" "+JSON.stringify(data)+"\n");
const {prisma:db}=require("./src/lib/prisma.ts");
const {realOrders}=require("./src/lib/order-scope.ts");
const {reviewQueue}=require("./src/lib/astra-payment-review.ts");
const {deskSignals}=require("./src/lib/desk-priority.ts");
const {summarize,salesCue}=require("./src/lib/sales-brief.ts");
const {paymentNotice}=require("./src/lib/astra-wallet.ts");
const {paymentEvidence}=require("./src/lib/payment-evidence.ts");
const {readReceipt}=require("./src/lib/astra-receipt-ocr.ts");
const {downloadIncoming}=require("./src/lib/astra-media-files.ts");
const {socialConversationHistory}=require("./src/lib/social-inbox-history.ts");
const end=new Date(),from=new Date(+end-30*86400000),range={gte:from,lte:end};
const count=(stats,k)=>{stats[k]=(stats[k]||0)+1};
const method=v=>({yape:"yape",plin:"plin",transferencia:"transfer",deposito:"deposit",depósito:"deposit",bcp:"bank",interbank:"bank",bbva:"bank",banco_nacion:"bank"})[String(v).toLowerCase()]||"unknown";
async function inspect(f,stats){
  let bytes;
  if(f.channel==="WEB"){
    const id=f.messageId.match(/^shop:(photo-[a-f0-9]{64}):0$/)?.[1];
    if(!id||f.attachmentId||!await db.chatMessage.findFirst({where:{conversationId:f.conversationId,id:f.messageId,messageType:"IMAGE",direction:"INBOUND",senderType:"CUSTOMER",OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},select:{id:true}}))throw Error();
    bytes=await require("./src/lib/web-voice.ts").webPhoto(id);
  }else bytes=await downloadIncoming({channel:f.channel,conversationId:f.conversationId,source:{id:f.messageId,media:{kind:f.kind==="PDF"?"document":"image",id:f.attachmentId||f.messageId}}});
  const parsed=await readReceipt(bytes,f.kind==="PDF");
  if(!parsed&&stats&&f.kind==="IMAGE"){
    // Only count a fixed dictionary of clues. Never log OCR, names, IDs or numbers.
    const text=require("node:child_process").spawnSync("tesseract",["stdin","stdout","-l","spa","--psm","11"],
      {input:bytes,encoding:"utf8",timeout:16000,maxBuffer:65000,env:{...process.env,OMP_THREAD_LIMIT:"1"}}).stdout||"";
    const q=text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    let found=false;
    for(const word of ["yape","yapeaste","plin","plineaste","transferencia","deposito","pendiente","operacion","constancia","exitoso","exitosa","transaccion","agente","efectivo","cuenta","original","bcp","bbva","interbank","pedido","producto","rechazado","importe","enviado"]){
      if(q.includes(word)){count(stats,"clue_"+word);found=true}
    }
    if(!found)count(stats,"noClues");
  }
  return parsed;
}
async function audit(){
  log("range",{from,end});
  for(const channel of ["WEB","WHATSAPP","MESSENGER"]){
    const stats={},proofs={},priority={};
    const signals=await deskSignals(channel);
    const sales=await db.astraSale.findMany({where:{channel,order:realOrders,OR:[{createdAt:range},{paymentReportedAt:range},{proofs:{some:{receivedAt:range}}}]},
      select:{conversationId:true,orderId:true,paymentReportedAt:true,reportedMethod:true,confirmedAt:true,order:{select:{status:true,total:true,paymentMethod:true}}}});
    const review=await db.astraSale.findMany({where:{channel,order:reviewQueue},select:{conversationId:true,reportedMethod:true,proofs:{where:{kind:{in:["IMAGE","PDF"]}},select:{detectedMethod:true,receiptDetails:true}}}});
    const key=new Set(sales.map(s=>s.conversationId));
    for(const s of review){
      count(priority,"queue");
      const evidence=paymentEvidence(s);
      count(priority,"shown_"+evidence.key);
      if(s.proofs.some(p=>p.detectedMethod))count(priority,"file_"+evidence.key);
      else if(s.reportedMethod)count(priority,"statementOnly_"+evidence.key);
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
      try{evidence=await inspect(f,proofs)}catch{count(proofs,"unavailable");continue}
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
    const candidates=[], extra={};
    const context=/\b(?:yape(?:e|aste)?|plin(?:ee|easte)?|pagu[eé]|dep[oó]sit[eoé]|transferencia|transfer[ií]|abono|voucher|comprobante|constancia de pago)\b/i;
    const fileIds=new Set(files.map(f=>f.messageId+"|"+f.attachmentId));

    function check(id,turns){
      const b=signals.get(id);
      const incoming=turns.filter(t=>t.incoming);
      const media=turns.filter(t=>t.incoming&&t.kind&&t.kind!=="TEXT");
      turns=turns.filter(t=>!t.kind||t.kind==="TEXT");
      if(!turns.some(t=>t.incoming)&&media.length){
        count(stats,"mediaOnly");
        if(summarize(media,b).lines.length)count(stats,"mediaSummary");
      }
      if(!turns.some(t=>t.incoming)){count(stats,"noCustomerText");return}
      count(stats,"examined");
      const result=summarize(turns,b);
      if(!result.lines.length)count(stats,"emptySummary");
      if(result.lines.some(([key])=>key==="Actividad"))count(stats,"eventSummary");
      if(incoming.filter(t=>t.kind==="TEXT"||!t.kind).every(t=>/^compartí mis datos/i.test(t.text)))count(stats,"contactOnly");
      if(incoming.filter(t=>t.kind==="TEXT"||!t.kind).every(t=>/^posventa ·/i.test(t.text)))count(stats,"caseOnly");
      if(result.lines.some(([label])=>label==="Cliente"))count(stats,"summaryCustomer");
      if(result.lines.some(([label])=>label==="Siguiente paso"))count(stats,"nextStep");
      if(result.lines.some(([label])=>label==="Productos"))count(stats,"products");
      const last=turns.at(-1);
      const cue=salesCue(b,last?.incoming?last.text:"");
      if(cue?.label==="Compra y garantía")count(stats,"buyAndWarranty");
      if(last?.incoming&&/\b(?:quiero comprar|quiero llevar|quiero pedir|quiero [1-9]|[1-9]\d? unidades|como pago|c[oó]mo (?:te |les |se )?pago|me interesa comprar|me lo llevo|p[aá]same (?:el |tu )?qr|donde pago|me das tu yape)\b/i.test(last.text)){
        for(const word of ["garantia","anula","cancela","reembolso","devolucion","estafa","reclamo","pedido","unidades","qr","pago"]){
          if(last.text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().includes(word))
            count(stats,(cue?"priority_":"check_")+word);
        }
      }
      if(b?.rank===1&&cue?.rank!==1)count(stats,"lostPaymentPriority");
      if(b?.rank===1&&(!result.lines.some(([label])=>label==="Pedido")||!result.lines.some(([label])=>label==="Siguiente paso")))count(stats,"missingReviewSummary");
      if(b?.reported&&!result.lines.some(([label])=>label==="Medio declarado"))count(stats,"missingDeclaration");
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
        if(context.test(row.preview)||paymentNotice(row.preview)||cue||targets.size<80)targets.add(row.conversationId);
      }
      for(const id of targets){
        try{
          const page=await socialConversationHistory("messenger",id);
          const relevant=page.data.filter(m=>+new Date(m.createdAt)>=+from&&+new Date(m.createdAt)<=+end&&!m.deletedAt&&!m.sendError&&!m.systemEvent);
          if(key.has(id)||relevant.some(m=>context.test(m.text||""))){
            for(const m of relevant.filter(m=>m.messageType==="incoming"))for(const file of m.attachments||[]){
              if(!file.id||fileIds.has(m.id+"|"+file.id))continue;
              const kind=require("./src/lib/social-inbox.ts").socialAttachmentKind(file);
              if(kind==="image"||file.mimeType==="application/pdf"||/\.pdf$/i.test(file.name||""))
                candidates.push({channel,conversationId:id,messageId:m.id,attachmentId:file.id,kind:kind==="image"?"IMAGE":"PDF"});
            }
          }
          const turns=relevant.sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)).slice(-35)
            .map(m=>({text:m.text||"",incoming:m.messageType==="incoming",kind:!m.text?.trim()&&m.attachments?.[0]?
              require("./src/lib/social-inbox.ts").socialAttachmentKind(m.attachments[0]):"TEXT"}));
          check(id,turns);
        }catch{count(stats,"historyUnavailable")}
        await new Promise(done=>setTimeout(done,150));
      }
    }else{
      const list=await db.conversation.findMany({where:{channel,lastMessageAt:range,contact:{OR:[{externalId:null},{NOT:{externalId:{startsWith:"SIMULATOR:"}}}]}},select:{id:true}});
      stats.active=list.length;
      const media=await db.chatMessage.findMany({where:{conversation:{channel,contact:{OR:[{externalId:null},{NOT:{externalId:{startsWith:"SIMULATOR:"}}}]}},
        messageType:{in:["IMAGE","DOCUMENT"]},direction:"INBOUND",senderType:"CUSTOMER",createdAt:range,
        OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},
        select:{id:true,conversationId:true,content:true,messageType:true,metadata:true,createdAt:true}});
      extra.incomingMedia=media.length;
      const potential=new Set((await db.chatMessage.findMany({where:{conversation:{channel},createdAt:range,
        OR:["yape","plin","transferencia","comprobante","pagué","pague","depósito","deposito","abono","voucher","transferí"].map(word=>({content:{contains:word,mode:"insensitive"}}))
      },select:{conversationId:true},distinct:["conversationId"]})).map(m=>m.conversationId));
      for(const m of media){
        if(fileIds.has(m.id+"|")||m.content==="Sticker")continue;
        if(!key.has(m.conversationId)&&!potential.has(m.conversationId)&&!context.test(m.content))continue;
        if(m.messageType==="DOCUMENT"&&!/\.pdf$/i.test(m.metadata?.fileName||""))continue;
        candidates.push({channel,conversationId:m.conversationId,messageId:m.id,attachmentId:"",kind:m.messageType==="IMAGE"?"IMAGE":"PDF"});
      }
      for(let i=0;i<list.length;i+=120){
        const ids=list.slice(i,i+120).map(c=>c.id);
        const messages=await db.$queryRaw`SELECT c.id,m.content AS text,m."senderType"='CUSTOMER' AS incoming FROM "Conversation" c
          CROSS JOIN LATERAL (SELECT content,"senderType","createdAt",id FROM "ChatMessage" WHERE "conversationId"=c.id AND "messageType"='TEXT' AND COALESCE(status,'') NOT IN ('failed','deleted')
            AND "createdAt">=${from} AND "createdAt"<=${end} ORDER BY "createdAt" DESC,id DESC LIMIT 35) m
          WHERE c.id=ANY(${ids}::text[]) ORDER BY c.id,m."createdAt",m.id`;
        const onlyFiles=ids.filter(id=>!messages.some(m=>m.id===id&&m.incoming));
        const other=onlyFiles.length?await db.chatMessage.findMany({where:{conversationId:{in:onlyFiles},createdAt:range,
          messageType:{in:["IMAGE","VIDEO","DOCUMENT","AUDIO"]},senderType:"CUSTOMER",direction:"INBOUND",
          OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},orderBy:{createdAt:"asc"},
          select:{conversationId:true,messageType:true}}):[];
        for(const id of ids)check(id,[...messages.filter(m=>m.id===id),
          ...other.filter(m=>m.conversationId===id).map(m=>({text:"",kind:m.messageType,incoming:true}))]);
      }
    }
    log(channel+"_summary",stats);
    extra.candidates=candidates.length;
    for(const candidate of candidates){
      try{
        const parsed=await inspect(candidate);
        if(!parsed){count(extra,"unclassified");continue}
        count(extra,"read_"+method(parsed.method));
        if(parsed.details.store)count(extra,"store");
        if(parsed.details.operation)count(extra,"withOp");
        if(key.has(candidate.conversationId))count(extra,"withChatSale");
      }catch{count(extra,"unavailable")}
    }
    log(channel+"_extra",extra);
  }
  const {getAdminOrders}=require("./src/lib/orders-service.ts");
  const queue=await getAdminOrders({status:"REVIEW"});
  const filters={total:queue.totalResults,files:queue.stats.withProof,unassigned:queue.unassigned,...queue.byMethod};
  for(const key of ["plin","yape","transfer","deposit","unknown","conflict"]){
    const part=await getAdminOrders({status:"REVIEW",method:key});
    if(part.totalResults!==(queue.byMethod[key]??0)||part.orders.some(o=>!o.astraSale||paymentEvidence(o.astraSale).key!==key))
      count(filters,"mismatch");
  }
  log("admin",filters);
}
audit().catch(e=>{log("failure",{code:/^P\d{4}$/.test(e.code)?e.code:"audit"});process.exitCode=1}).finally(()=>db.$disconnect());
