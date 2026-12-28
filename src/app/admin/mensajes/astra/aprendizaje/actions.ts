"use server";

import { redirect } from "next/navigation";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { decideLesson, lessonImage, pendingLesson } from "@/lib/astra-lesson-review";
import { recoverLesson } from "@/lib/astra-quality-worker";

const path="/admin/mensajes/astra/aprendizaje";

export async function reviewCase(form:FormData) {
  await requireMessagingOwner();
  const id=String(form.get("id"));
  const row=await (form.get("recover")==="1" ? recoverLesson(id) : pendingLesson(id)).catch(()=>null);
  if(!row)redirect(path+"?notice=missing");
  if(row.rule==="photo" && !row.imageHash) {
    const image=await lessonImage(row).catch(()=>null);
    if(image)await prisma.superBotCorrection.updateMany({where:{id:row.id,status:"PENDING",imageHash:null},data:{imageHash:image.hash}});
  }
  redirect(path+"?id="+encodeURIComponent(row.id));
}

export async function decide(form:FormData) {
  const owner=await requireMessagingOwner();
  const action=String(form.get("action"));
  if(action==="revoke" && form.get("confirmed")!=="on")redirect(path+"?notice=stale");
  const ok=await decideLesson(String(form.get("id")),action,owner.userId,String(form.get("code")),
    String(form.get("revision")),form.get("confirmed")==="on").catch(()=>false);
  redirect(path+"?notice="+(ok?action:"stale"));
}
