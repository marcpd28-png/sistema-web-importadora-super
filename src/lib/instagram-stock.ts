import { prisma } from "./prisma";
import { socialRequest, type SocialConversation, type SocialMessage, type SocialPage } from "./social-inbox";
import { salesPhotoFile, socialStockReply } from "./astra-sales-photos";
import { uploadVerifiedFile, type CatalogUpload } from "./astra-catalog-upload";
import { defaults } from "./astra-policy";
import { receiptKey } from "./astra-collection";
import { draftServices } from "./whatsapp-draft";

// A dedicated switch, scoped to one connected Instagram inbox. Never inherit
// an authorization from Messenger or from a formerly connected account.
const prefix = "INSTAGRAM_STOCK:";
const numeric = (id: string) => typeof id === "string" && /^\d{1,32}$/.test(id);
type Inbox = { id: string; name: string; channel: string; status: string };
type Control = { inboxId: string; since: number };
type Message = SocialMessage & { type?:string; parentId?:string };
type Conversation = SocialConversation & { createdAt?:string; type?:string };

export async function connectedInstagram() {
  const found: Inbox[] = [];
  for (let page=1; page<=100; page++) {
    const result = await socialRequest<{data:Inbox[];pageCount:number}>(`/inboxes?page=${page}&perPage=50`,
      undefined, undefined, AbortSignal.timeout(5000));
    found.push(...result.data.filter(i => i.channel === "instagram" && i.status === "connected" && numeric(i.id)));
    if (page >= result.pageCount) return found.map(({id,name}) => ({id,name}));
  }
  throw Error("No se pudo verificar la cuenta de Instagram.");
}

export async function instagramControl():Promise<Control | undefined> {
  const active = await prisma.astraDeliveryChannel.findMany({
    where:{channel:{startsWith:prefix},enabledFrom:{not:null}},take:2,
  });
  if (active.length !== 1 || !active[0].enabledFrom) return;
  const inboxId = active[0].channel.slice(prefix.length);
  if (numeric(inboxId)) return { inboxId, since: +active[0].enabledFrom };
}

export async function setInstagramStock(id:string, enable:boolean) {
  if (!numeric(id)) throw Error("Cuenta no válida.");
  if (!enable) {
    await prisma.astraDeliveryChannel.updateMany({where:{channel:prefix+id},data:{enabledFrom:null}});
    return;
  }
  if (!(await connectedInstagram()).some(i=>i.id===id)) throw Error("Primero vincula Instagram en ChatbotX.");
  await prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(77201921)`;
    if (await tx.astraDeliveryChannel.findFirst({where:{channel:{startsWith:prefix},enabledFrom:{not:null}}})) return;
    const enabledFrom = new Date();
    await tx.astraDeliveryChannel.upsert({where:{channel:prefix+id},create:{channel:prefix+id,enabledFrom},update:{enabledFrom}});
  });
}

function binding(c: Conversation, control: Control) {
  if (!numeric(c.id) || c.botEnabled !== true || c.assignedUserId || c.archivedAt || c.type === "comment") return;
  const inboxes = c.contactInboxes.filter(i=>i.channel==="instagram");
  if (inboxes.length===1 && inboxes[0].inboxId===control.inboxId && numeric(inboxes[0].id)) return inboxes[0].id;
}

async function latest(id:string, control:Control) {
  const {data:c} = await socialRequest<{data:Conversation}>("/conversations/"+id);
  const contact = binding(c,control);
  if (!contact || c.id!==id) return;
  const {data} = await socialRequest<SocialPage<Message>>("/conversations/"+id+"/messages?perPage=10");
  return data.filter(m=>m.contactInboxId===contact)
    .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt) || b.id.localeCompare(a.id,"en",{numeric:true}))[0];
}

const provider = {
  latest,
  enabled: draftServices.enabled,
  upload: async (photos:Parameters<typeof salesPhotoFile>[0])=>uploadVerifiedFile(await salesPhotoFile(photos)),
  send: (id:string, inboxId:string, key:string, part:{text:string}|{mediaFile:CatalogUpload})=>
    socialRequest<SocialMessage>("/conversations/"+id+"/messages",{inboxId,...part},key),
};

function recent(m:Message, control:Control) {
  const at = Date.parse(m.createdAt);
  return at >= control.since && at <= Date.now() && Date.now()-at < 120000;
}

// Text first: Instagram media must never be mistaken for the item requested.
// A failed/uncertain POST is terminal for this inbound ID, even after restart.
export async function instagramStockTurn(c:Conversation, control:Control, io=provider) {
  const contact = binding(c,control);
  if (!contact) return;
  const msg = await io.latest(c.id,control);
  if (!msg || !numeric(msg.id) || msg.contactInboxId!==contact || !recent(msg,control) ||
      msg.messageType!=="incoming" || msg.deletedAt || msg.sendError || msg.systemEvent || msg.parentId ||
      !["text","message"].includes(msg.type ?? "") || msg.attachments?.length || !msg.text?.trim()) return;
  const key = {channel:"INSTAGRAM",conversationId:c.id,messageId:msg.id};
  const where = {channel_conversationId_messageId:key};
  if (await prisma.astraDispatch.findUnique({where})) return;
  const offer = await socialStockReply(msg.text,defaults);
  if (!offer || offer.text.length>1000) return;
  const claim = await prisma.astraDispatch.createMany({data:[{...key,state:"checking"}],skipDuplicates:true});
  if (!claim.count) return;
  const request = receiptKey(key.channel,control.inboxId,c.id,msg.id);
  let state="review";
  const valid = async (last:string) => {
    let current=await io.latest(c.id,control);
    // A provider acknowledgement can precede its history entry. Retry only
    // the read, and only while the same original request is still the last ID.
    for (const delay of [300,700]) {
      if (last===msg.id || current?.id!==msg.id) break;
      await new Promise(resolve=>setTimeout(resolve,delay));
      current=await io.latest(c.id,control);
    }
    if (!current || current.id!==last || current.contactInboxId!==contact || current.deletedAt || current.sendError ||
        current.systemEvent || (last===msg.id ? current.messageType!=="incoming" || current.text!==msg.text ||
          current.type!==msg.type || current.parentId || current.attachments?.length : current.messageType!=="outgoing")) return false;
    const repeat=await socialStockReply(msg.text!,defaults);
    if (!repeat || repeat.text!==offer.text || JSON.stringify(repeat.photos)!==JSON.stringify(offer.photos)) return false;
    const setting = await instagramControl();
    return setting?.inboxId===control.inboxId && setting.since===control.since && recent(msg,control) && await io.enabled();
  };
  try {
    const mediaFile=offer.photos.length ? await io.upload(offer.photos).catch(()=>undefined) : undefined;
    if (!await valid(msg.id)) return;
    state="unknown";
    const text=offer.photos.length && !mediaFile ? offer.text+"\nNo pude adjuntar la foto." : offer.text;
    const reply=await io.send(c.id,control.inboxId,request,{text});
    if (!reply || !numeric(reply.id) || reply.sendError) return;
    if (mediaFile) {
      state="partial";
      if (!await valid(reply.id)) return;
      const image=await io.send(c.id,control.inboxId,receiptKey(request,"photo"),{mediaFile});
      if (!image?.id || image.sendError) return;
    }
    state=offer.photos.length && !mediaFile ? "partial" : "accepted";
  } finally {
    await prisma.astraDispatch.update({where,data:{state}});
  }
}

export async function instagramStockLoop() {
  const control=await instagramControl();
  if (!control || !await provider.enabled()) return;
  const since=Math.max(control.since,Date.now()-120000);
  let cursor:string|null=null;
  for(let page=0;page<20;page++){
    const params=new URLSearchParams({channel:"instagram",botCategory:"all",perPage:"50"});
    if(cursor)params.set("cursor",cursor);
    const result:SocialPage<Conversation>=await socialRequest("/conversations?"+params);
    const recentRows=result.data.filter(c=>Date.parse(c.lastActivityAt || c.createdAt || "")>=since && binding(c,control));
    for(let i=0;i<recentRows.length;i+=4) {
      const outcomes=await Promise.allSettled(recentRows.slice(i,i+4).map(c=>instagramStockTurn(c,control)));
      if (outcomes.some(r=>r.status==="rejected")) console.warn("[instagram] No se pudo verificar una consulta de stock.");
    }
    const tail=result.data.at(-1);
    if(!tail || !result.nextCursor || cursor===result.nextCursor || Date.parse(tail.lastActivityAt || tail.createdAt || "")<since)return;
    cursor=result.nextCursor;
  }
}
