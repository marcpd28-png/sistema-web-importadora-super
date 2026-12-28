import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { fingerprint, learningEnabled, lessonKey, photoKey, type LessonRef } from "./astra-learning";
import type { AstraChannel, Evidence, Policy } from "./astra-policy";

type Db = Pick<Prisma.TransactionClient,"superBotCorrection">;

// The lookup never includes a price, stock figure or customer-authored response.
export async function approvedLesson(channel:AstraChannel,source:string|Buffer,p:Policy,db:Db=prisma):Promise<LessonRef|undefined> {
  if (!learningEnabled(p,Buffer.isBuffer(source))) return;
  const key=typeof source==="string" ? lessonKey(channel,source,p) : photoKey(channel,fingerprint(source));
  if (!key) return;
  const row=await db.superBotCorrection.findUnique({where:{activeKey:key,status:"ACCEPTED",channel:"ASTRA_"+channel}});
  if (row?.productId && row.productCode && row.preview && row.id.startsWith("lesson:") &&
      (row.rule==="photo" ? row.imageHash && photoKey(channel,row.imageHash)===key : lessonKey(channel,row.original,p)===key))
    return {id:row.id,key,channel,productId:row.productId,code:row.productCode,name:row.preview};
}

export async function lessonStillActive(ev:Evidence,raw:string,p:Policy,db:Db=prisma) {
  const ref=ev.lesson;
  if (!ref || !learningEnabled(p,!!ev.mediaQuote) || ev.resolution?.groups.length!==1 || ev.resolution.type!=="products") return false;
  const item=ev.resolution.groups[0].unavailable ?? (ev.products.length===1 ? ev.products[0] : undefined);
  if (!item || item.id!==ref.productId || item.code!==ref.code || item.name!==ref.name) return false;
  const current=await db.superBotCorrection.findUnique({where:{id:ref.id,channel:"ASTRA_"+ref.channel,
    activeKey:ref.key,status:"ACCEPTED",productId:ref.productId,productCode:ref.code,preview:ref.name}});
  if (!current) return false;
  if (ev.mediaQuote) return current.rule==="photo" && ev.medium==="image" && ev.mediaQuote.code===ref.code &&
    raw==="precio "+ref.code && !!current.imageHash && photoKey(ref.channel,current.imageHash)===ref.key;
  return !ev.medium && current.rule!=="photo" && lessonKey(ref.channel,raw,p)===ref.key;
}
