import type { Turn } from "./whatsapp-draft";
import { validCustomer } from "./astra-conversation";
import { plainCustomer, priceRequest, protectedInquiry, windowMs } from "./astra-sales-context";
import { protectedPhoto, supportThread } from "./astra-photo-guide";

// A single shop photo and a price question, in either order. Never infer
// which attachment a customer meant when more than one is pending.
export function webPhotoPrice(turns:Turn[],since:Date) {
  const [a,b,c]=turns;
  if(!a || !b || !validCustomer(a) || !validCustomer(b) || b.createdAt<since ||
     +a.createdAt<+b.createdAt || +a.createdAt- +b.createdAt>=120000 ||
     (c?.direction==="INBOUND" && +a.createdAt- +c.createdAt<180000) || supportThread(turns))return;
  const image=a.media?a:b, text=a.media?b:a;
  if(image.media?.kind!=="image" || image.media.id!==image.id || !/^shop:photo-[a-f0-9]{64}:0$/.test(image.id) ||
     plainCustomer(image).trim() || text.messageType!=="TEXT" || text.media || !/^shop:[a-z0-9_-]+:0$/i.test(text.id) ||
     priceRequest(text.content)!=="precio" || turns.slice(0,8).some(t=>+a.createdAt- +t.createdAt<windowMs &&
     (protectedPhoto(t.content) || protectedInquiry(t.content) || (t.senderType==="AGENT" && !t.astraReply))))return;
  return {image,text};
}
