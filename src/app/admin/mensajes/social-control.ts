"use server";
import {z} from "zod";
import {getMessageCenterSession} from "@/lib/auth";
import {controlSocial} from "@/lib/social-control";
import {SocialInboxError} from "@/lib/social-inbox";

export async function socialControl(input:unknown){
  const actor=await getMessageCenterSession();
  const parsed=z.object({channel:z.enum(["messenger","tiktok"]),id:z.string().regex(/^\d{1,32}$/),action:z.enum(["read","take","resume","finish"])}).safeParse(input);
  if(!actor||!parsed.success)return {error:"Acceso no disponible."};
  const {channel,id,action}=parsed.data;
  try{return await controlSocial(actor,channel,id,action)}
  catch(e){return {error:e instanceof SocialInboxError?e.message:"No se pudo verificar el control del chat. Vuelve a abrirlo."}}
}
