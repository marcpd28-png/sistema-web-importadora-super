import { prisma } from "./prisma";
import { receiptKey } from "./astra-collection";
import { galleryCaptions, type ProductPhoto } from "./astra-product-delivery";
import { readSalesThread, salesKey, sendSalesAnswer, uploadProductPhotos } from "./astra-sales-provider";

export function whatsappCards(text:string, photos:ProductPhoto[], photoOnly = false) {
  if (!photos.length) return [{text, photo:undefined}];
  if (photoOnly) return photos.map(photo => ({text:"", photo}));
  const captions = photos.length===1 ? [text] : galleryCaptions(text,photos.map(p=>p.code));
  return captions?.map((caption,i)=>({text:caption,photo:photos[i]}));
}

const io = {read:readSalesThread, send:sendSalesAnswer, upload:uploadProductPhotos,
  controls:async (channel:"WHATSAPP")=>prisma.astraDeliveryChannel.findMany({where:{channel:{in:[channel,salesKey(channel)]}}}),
  blocked:async (chat:{channel:"WHATSAPP";conversationId:string},messageId:string)=>Boolean(
    await prisma.astraHandoff.findFirst({where:{...chat,closedAt:null}}) ||
    await prisma.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}}) ||
    await prisma.astraCheckout.findFirst({where:{...chat,OR:[{messageId},{createdAt:{gte:new Date(Date.now()-86400000)},status:{in:["unknown","sending","partial"]}}]}})),
  store:async (data:import("@prisma/client").Prisma.AstraCheckoutCreateManyInput)=>prisma.astraCheckout.createMany({skipDuplicates:true,data:[data]})
};
export async function whatsappDelivery(
  conversationId:string, messageId:string, receivedAt:Date, since:Date,
  text:string, photos:ProductPhoto[], verify:(first:boolean)=>Promise<boolean>,
  markSending:()=>Promise<void>, provider=io, photoOnly=false,
  quantityFor?: import("./astra-quantity-context").QuantityTarget,
  commercial?: import("./astra-commercial-memory").Commercial
) {
  const channel = "WHATSAPP" as const;
  const chat = {channel,conversationId};
  const id = receiptKey(channel,conversationId,messageId);
  const cards = whatsappCards(text,photos,photoOnly);
  if (!cards?.length) return "review";
  async function allowed() {
    const controls = await provider.controls(channel);
    return controls.length===2 && controls.every(c=>c.enabledFrom && c.enabledFrom<=receivedAt &&
      (c.channel!==channel || +c.enabledFrom===+since)) &&
      !await provider.blocked(chat,messageId);
  }
  if (!await allowed()) return "review";
  const uploads = await Promise.all(cards.map(c=>c.photo ? provider.upload(channel,[c.photo]) : undefined));
  let lastId=messageId, key=id;
  for (const [i,card] of cards.entries()) {
    const thread=await provider.read(chat);
    if (!thread || thread.hadAgent || thread.lastId!==lastId ||
        (i ? !thread.canNotify || !thread.previousBot || thread.previousId!==lastId || thread.incoming.length :
          !thread.enabled || thread.incoming[0]?.messageId!==messageId) ||
        !await allowed() || !await verify(!i) || Date.now()-+receivedAt>=120000)
      return i ? "partial" : "review";
    const target=i ? {...thread,previousOptionKey:key} : thread;
    if (!i) await markSending();
    else key=receiptKey(id,"option",String(i+1));
    const outgoing = quantityFor && cards.length === 1 && card.text === text ? { ...target, quantityFor } : target;
    const sent=await provider.send(commercial && i===cards.length-1 ? {...outgoing,commercial} : outgoing,card.text,key,uploads[i]);
    if (!sent) return i ? "partial" : "unknown";
    lastId=sent;
  }
  const choices=photos.filter(p=>!p.reference).map(p=>p.code);
  if (choices.length && choices.every(code=>text.includes("("+code+")")) && /S\//.test(text)) {
    await provider.store({
      id,...chat,messageId,kind:choices.length>1?"select":"ask",status:"accepted",outgoingId:lastId,
      payload:{choices,asking:true,shown:photos.map(p=>p.url),
        ...(choices.length===1 && text.endsWith("¿Te preparo una unidad de este modelo?") ? {proposedQty:1} : {})}
    });
  }
  return "accepted";
}
