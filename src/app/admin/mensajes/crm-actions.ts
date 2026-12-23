"use server";

import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { crmChat,readCrm,readNote,writeCrm } from "@/lib/chat-crm";

async function viewer(){
  const actor=await getMessageCenterSession();
  if(!actor)throw Error("Sesión no disponible");
  return actor;
}

export async function crmData(chat?:unknown){
  return readCrm(prisma,await viewer(),chat===undefined?undefined:crmChat.parse(chat));
}
export async function crmSave(data:unknown){
  return writeCrm(prisma,await viewer(),data);
}
export async function crmNote(chat:unknown){
  return readNote(prisma,await viewer(),crmChat.parse(chat));
}
