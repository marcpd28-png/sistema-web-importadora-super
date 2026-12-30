import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { currentPolicy } from "./astra-policy-store";
import { socialConversation, socialRequest, type SocialMessage } from "./social-inbox";
import { socialConversationHistory } from "./social-inbox-history";
import { saveSocialAuthor } from "./social-message-authors";
import { directSales, enabledFrom, messengerProductCode, messengerPhotoCode } from "./astra-direct-sales";
import { socialStockReply } from "./astra-sales-photos";
import { collectProof, receiptKey, type Incoming } from "./astra-collection";
import { socialAttachmentKind } from "./social-inbox";
import { greetMessengerReply, messengerFirstName, messengerInquiry, messengerLink } from "./messenger-inquiry";
import { draftServices } from "./whatsapp-draft";

export async function messengerMessagesSince(id: string, since: number, target?: string) {
  let cursor: string | null = null;
  const seen = new Set<string>();
  const messages: SocialMessage[] = [];
  do {
    const page = await socialConversationHistory("messenger", id, cursor, true);
    messages.push(...page.data);
    const oldest = Math.min(...page.data.map(m => Date.parse(m.createdAt)));
    if (!page.nextCursor || oldest < since || (target && messages.some(m => m.id === target) &&
        messages.length - messages.findIndex(m => m.id === target) > 24)) break;
    if (seen.has(page.nextCursor)) throw Error("Repeated Messenger cursor");
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  } while (cursor);
  return messages.sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt) || b.id.localeCompare(a.id,"en",{numeric:true}));
}

export async function redirectMessenger(job: {conversationId:string; messageId:string; receivedAt:Date}, start: Date) {
  const { conversationId, messageId, receivedAt } = job;
  if (receivedAt < start || Date.now() - +receivedAt >= 86400000) return;
  const since = await enabledFrom("MESSENGER");
  if (!since || +receivedAt < since) return;
  const key = {channel:"MESSENGER",conversationId,messageId};
  const unique = {channel_conversationId_messageId:key};
  let record = await prisma.astraCheckout.findUnique({where:unique});
  if (record && (record.kind !== "messenger-link" || record.status === "accepted")) return;
  const policy = (await currentPolicy("MESSENGER")).config;
  if (!policy.enabled) return;
  const messages = await messengerMessagesSince(conversationId, +receivedAt - 86400000, messageId);
  const event = messages.find(m => m.id === messageId);
  if (!event || event.messageType !== "incoming" || event.deletedAt || event.systemEvent || event.sendError) return;
  const files: Incoming["files"] = (event.attachments || []).flatMap<Incoming["files"][number]>(f =>
    socialAttachmentKind(f)==="image" ? [{attachmentId:f.id,kind:"IMAGE"}] :
    f.mimeType==="application/pdf" ? [{attachmentId:f.id,kind:"PDF"}] : []);
  const incoming: Incoming = {...key, channel:"MESSENGER", receivedAt, text:event.text || "", files};
  if (!record) {
    // Keep the original referral for everything except a verified shortage.
    // Only the newest inbound text may trigger an automatic gallery.
    if (event.id === messages[0]?.id && !event.attachments?.length && Date.now()-+receivedAt<120000 &&
        await socialStockReply(incoming.text,policy) &&
        await directSales({...key,receivedAt,state:"running"},undefined,true)) return;
    let code = await messengerProductCode(incoming.text);
    if (!code && files.length===1 && files[0].kind==="IMAGE" && policy.images && policy.matchPhoto) {
      const {messengerTurns} = await import("./astra-review");
      const {localPhotoDraft} = await import("./astra-media");
      const turns=messengerTurns(messages.slice(messages.indexOf(event)));
      code=await messengerPhotoCode(turns,messageId,incoming,async source=>{
        const match=await localPhotoDraft("MESSENGER",conversationId,source,policy).catch(()=>undefined);
        return match?.status===200 ? match.evidence?.mediaQuote : undefined;
      });
    }
    const question = messengerInquiry(messages,messageId,policy.history,code);
    if (!question) return;
    record = await prisma.$transaction(async tx => {
      await collectProof(tx,incoming);
      return tx.astraCheckout.upsert({where:unique,update:{},create:{...key,id:randomUUID(),kind:"messenger-link",payload:{question},status:"pending"}});
    });
  }
  if (record.kind!=="messenger-link" || record.status==="accepted") return;
  const {conversation,inbox} = await socialConversation(conversationId,"messenger");
  if (conversation.archivedAt || conversation.assignedUserId || !conversation.botEnabled || inbox.id!==event.contactInboxId ||
      Date.now()-Date.parse(event.createdAt)>=86400000 || !await draftServices.enabled()) return;
  const firstName = messengerFirstName(conversation.contact);
  const payload = record.payload;
  if (firstName && payload && typeof payload === "object" && !Array.isArray(payload) && typeof payload.question === "string" && !payload.firstName) {
    await prisma.astraCheckout.update({where:{id:record.id},data:{payload:{...payload,firstName}}});
  }
  const text = greetMessengerReply("Continúa tu consulta en nuestro chat de ventas.", firstName) + "\n" + messengerLink + record.id;
  const reply=await socialRequest<SocialMessage>("/conversations/"+conversationId+"/messages",
    {inboxId:inbox.inboxId,text}, "astra-link-"+receiptKey("MESSENGER",conversationId,messageId));
  if(!reply?.id || reply.sendError) throw Error("Messenger did not accept the reply");
  await prisma.astraCheckout.update({where:{id:record.id},data:{status:"accepted",outgoingId:reply.id}});
  await saveSocialAuthor("messenger",conversationId,reply.id,"Astra");
}
