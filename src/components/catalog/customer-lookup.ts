"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { webChatState } from "@/lib/web-chat";
import { prisma } from "@/lib/prisma";
import { policySchema, defaults } from "@/lib/astra-policy";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { identifyPrivate, previousShopProducts } from "@/app/asistente/prueba-astra/visual-memory";
import { audioKind, localTranscript } from "@/lib/astra-media-files";

const limit=createSuperBotRateLimiter({perClientLimit:6,globalLimit:36});
let scanning=false;
type Found={text:string;codes:string[]};
const empty=(text:string):Found=>({text,codes:[]});
async function permitted(session:string,kind:string){
  const [chat,channel,settings,revision]=await Promise.all([
    webChatState(session),prisma.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}),
    prisma.storeSettings.findUnique({where:{id:1},select:{botMasterSwitch:true}}),
    prisma.astraPolicy.findFirst({where:{channel:"WEB"},orderBy:{revision:"desc"},select:{config:true}})
  ]);
  const policy=revision?policySchema.safeParse(revision.config).data:defaults;
  return !!(chat?.botEnabled && !chat.assignedUserId && chat.status!=="CERRADO" &&
    channel?.enabledFrom && settings?.botMasterSwitch && policy?.enabled && policy.catalog!=="advisor" &&
    (kind==="voice"?policy.voice:kind!=="photo" || policy.images&&policy.matchPhoto));
}

// Narrow read-only input. No raw chat commands, stored pilot state, user IDs,
// order IDs or URLs are accepted. Frames are transient and never sent to the model.
export async function customerLookup(session:string,kind:"photo"|"voice"|"last"|"week",data:FormData):Promise<Found>{
  const h=await headers();
  const origin=URL.parse(h.get("origin")||"");
  const unavailable=empty("Esta consulta no está disponible ahora. Puedes continuar en el chat.");
  if(!origin||origin.host!==h.get("host")||!z.string().uuid().safeParse(session).success||
     !["photo","voice","last","week"].includes(kind)||!(data instanceof FormData)||
     !limit.check(session).allowed||!await permitted(session,kind))return unavailable;
  if(kind==="last"||kind==="week"){
    const account=await getSession();
    if(!account||account.role!=="USERSHOP"||account.requirePasswordChange)
      return empty("Para consultar compras anteriores, inicia sesión con tu cuenta de cliente.");
    const result=await previousShopProducts(account.userId,kind==="week");
    const current=await getSession();
    if(!current||current.userId!==account.userId||current.role!=="USERSHOP"||current.requirePasswordChange||!await permitted(session,kind))return unavailable;
    return {text:result.text,codes:result.codes};
  }
  if(scanning)return empty("Hay otra consulta en curso. Vuelve a intentarlo en unos segundos.");
  scanning=true;
  try{
    const parts=data.getAll("sample");
    if(!parts.length||parts.length>(kind==="voice"?1:3))return unavailable;
    const buffers:Buffer[]=[];
    let size=0;
    for(const file of parts){
      if(!(file instanceof File)||!file.size||(size+=file.size)>780000)return unavailable;
      const b=Buffer.from(await file.arrayBuffer());
      if(kind==="photo"&&b.subarray(0,3).toString("hex")!=="ffd8ff")return unavailable;
      buffers.push(b);
    }
    if(kind==="voice"){
      if(!audioKind(buffers[0]))return empty("No pude reconocer el formato. Graba una nota de voz desde el chat.");
      const transcript=await localTranscript(buffers[0]).catch(()=>"");
      return empty(transcript?"Escuché «"+transcript.slice(0,500)+"». Copia tu consulta al chat para confirmarla.":"No pude transcribir el audio. Prueba con una nota más corta.");
    }
    const result=await identifyPrivate(buffers,{});
    if(!await permitted(session,kind))return unavailable;
    return {text:result.text.replace(/^Referencia de [^.]+\. /,""),codes:result.codes.slice(0,5)};
  }catch{return empty("No pude analizar el archivo. Prueba con otra foto o escribe el código.");}
  finally{scanning=false;}
}
