import type { SuperBotCorrection } from "@prisma/client";
import { prisma } from "./prisma";
import { currentPolicy } from "./astra-policy-store";
import { fingerprint, learningEnabled, lessonChannel, lessonChannels, lessonKey, photoKey } from "./astra-learning";
import { lessonReply } from "./astra-sales-resolution";
import { primaryPhoto } from "./astra-product-delivery";
import { catalogTitle, currentOptions } from "./astra-catalog-retrieval";
import { cleanImage, downloadIncoming } from "./astra-media-files";
import { reaction, protectedPhoto, operationalPhoto } from "./astra-photo-guide";
import { readProductLabel, validPhotoSku } from "./astra-local-photo";
import { reviewedSheet } from "./astra-reviewed-sheets";
import { words } from "./astra-policy";

const month=30*86400000;
export const scope={channel:{in:lessonChannels},id:{startsWith:"lesson:"}};
export async function pendingLesson(id:string) {
  if(!/^lesson:[\w-]{1,100}$/.test(id))return;
  return prisma.superBotCorrection.findFirst({where:{...scope,id,status:"PENDING",createdAt:{gte:new Date(Date.now()-month)}}});
}

export async function lessonImage(row:SuperBotCorrection) {
  const channel=lessonChannel(row.channel);
  if(!channel || row.rule!=="photo" || !row.preview || row.status!=="PENDING")return;
  const source=await prisma.astraQuality.findFirst({where:{channel,conversationId:row.conversationId,id:row.id.slice(7)}});
  if(!source)return;
  const {conversationId,messageId}=source;
  if(await prisma.astraProof.findFirst({where:{channel,conversationId,messageId},select:{id:true}}))return;
  const bytes=await downloadIncoming({channel,conversationId,source:{id:messageId,media:{kind:"image",id:row.preview}}});
  if(reaction(bytes) || reviewedSheet(bytes))return;
  const src=await cleanImage(bytes);
  const label=await readProductLabel(bytes).catch(()=>null);
  if(label && (protectedPhoto(label.text) || operationalPhoto(label.text)))return;
  const hash=fingerprint(bytes);
  if(row.imageHash && row.imageHash!==hash)return;
  return {src,hash,printed:label?.code};
}

export type Trial={error:string} | {
  key:string; revision:string; imageHash?:string; productId:string; code:string; name:string;
  price:string; stock:number; photo:string; sample:number; matches:number; agreed:number; conflicts:number;
};
export async function trialLesson(row:SuperBotCorrection,code:string,image?:Awaited<ReturnType<typeof lessonImage>>):Promise<Trial> {
  const channel=lessonChannel(row.channel);
  const photo=row.rule==="photo";
  const key=channel && (photo ? image && photoKey(channel,image.hash) : lessonKey(channel,row.original));
  if(!channel || !key || row.status!=="PENDING")return {error:"El caso o la foto original ya no están disponibles para verificar."};
  if(!/^[A-Z0-9][A-Z0-9._-]{1,48}$/.test(code) || (photo && !validPhotoSku(code)))return {error:"Revisa el código de catálogo."};
  if(image?.printed && image.printed!==code)return {error:"El código impreso en la imagen es diferente."};
  const {config:p,revision:policyVersion}=await currentPolicy(channel);
  if(!learningEnabled(p,photo) || (!photo && p.rules.some(r=>(" "+words(row.original)+" ").includes(" "+words(r.phrase)+" "))))
    return {error:"Revisa las opciones de interpretación, correcciones y fotos o las respuestas fijas de este canal."};
  if(await prisma.superBotCorrection.findUnique({where:{activeKey:key}}))
    return {error:"Ya hay una corrección activa para esta consulta en el canal. Revísala antes de sustituirla."};
  const product=await prisma.product.findUnique({where:{code},select:{id:true,code:true,name:true}});
  if(!product)return {error:"No encontré ese código en el catálogo."};
  const item=catalogTitle(product);
  const ref={id:row.id,channel,key,productId:item.id,code,name:item.name};
  const [card]=await currentOptions([item]);
  const url=card && primaryPhoto(card);
  if(!card || !url)return {error:"Se requiere una ficha disponible con precio, stock y foto verificados."};
  const reply=await lessonReply(ref,row.original,p,photo ? row.preview! : undefined);
  if(!reply || reply.evidence.products[0]?.id!==item.id || reply.evidence.products[0]?.photo!==url)
    return {error:"La ficha no coincide con la familia, marca, modelo o versión solicitada, o requiere revisión."};
  // Apply the exact same matching key to earlier examples. Only suggestions
  // from independent conversations are usable as corroborating evidence.
  const examples=await prisma.superBotCorrection.findMany({where:{channel:row.channel,id:{not:row.id},
    conversationId:{not:row.conversationId},createdAt:{gte:new Date(Date.now()-month)},
    status:{in:["PENDING","ACCEPTED"]},rule:photo?"photo":{not:"photo"},
    ...(photo ? {imageHash:{not:null}} : {})},
    orderBy:[{createdAt:"desc"},{id:"desc"}],take:250,
    select:{id:true,original:true,imageHash:true,productCode:true}});
  const matches=examples.filter(t=>photo ? t.imageHash===image?.hash : lessonKey(channel,t.original)===key);
  const conflicts=matches.filter(t=>t.productCode && t.productCode!==code).length;
  const agreed=matches.filter(t=>t.productCode===code).length;
  const revision=fingerprint(JSON.stringify([ref,row.productCode,row.preview,card.unitPrice,card.stockUnits,url,policyVersion,
    matches.map(m=>[m.id,m.productCode])]));
  return {revision,key,productId:item.id,code,name:item.name,photo:url,price:card.unitPrice,stock:card.stockUnits,imageHash:image?.hash,
    sample:examples.length,matches:matches.length,agreed,conflicts};
}

export async function decideLesson(id:string,action:string,userId:string,code="",revision="",confirmed=false) {
  if(!/^lesson:[\w-]{1,100}$/.test(id))return false;
  const reviewed={reviewedBy:userId,reviewedAt:new Date()};
  if(action==="reject" || action==="revoke") {
    const revoke=action==="revoke";
    const result=await prisma.superBotCorrection.updateMany({
      where:{...scope,id,status:revoke?"ACCEPTED":"PENDING"},
      data:{...reviewed,status:revoke?"REVOKED":"REJECTED",activeKey:null,preview:null,imageHash:null}});
    return result.count===1;
  }
  if(action!=="approve" || !confirmed || !revision)return false;
  const row=await pendingLesson(id);
  if(!row)return false;
  const image=await lessonImage(row);
  const trial=await trialLesson(row,code,image);
  if("error" in trial || trial.conflicts || revision!==trial.revision)return false;
  try {
    const updated=await prisma.superBotCorrection.updateMany({
      where:{id,status:"PENDING",channel:row.channel,productCode:row.productCode,preview:row.preview,original:row.original},
      data:{...reviewed,status:"ACCEPTED",activeKey:trial.key,productId:trial.productId,productCode:trial.code,
        preview:trial.name,imageHash:trial.imageHash ?? null}});
    return updated.count===1;
  } catch(error) {
    if((error as {code?:string}).code==="P2002")return false;
    throw error;
  }
}
