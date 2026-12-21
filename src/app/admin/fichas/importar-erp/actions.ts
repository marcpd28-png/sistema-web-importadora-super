"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { getFacturadorConfig } from "@/lib/facturador/client";
import { processSheet } from "@/lib/facturador/editorial-inbound";

const schema=z.object({
  internal_id:z.string().trim().min(1).max(64),
  name_long:z.string().max(20000),
  factory_code:z.string().max(250),
  stamp:z.string().max(64),
}).strict();

export async function transferEditor(input:unknown) {
  const session=await getSession();
  if (session?.role!=="ADMIN" || session.requirePasswordChange) return "ACCESO";
  const parsed=schema.safeParse(input);
  if (!parsed.success) return "FORMATO";
  const {stamp,...row}=parsed.data;
  if (/[<>]/.test(row.name_long+row.factory_code)) return "FORMATO";
  const result=await processSheet(getFacturadorConfig().source,row,{stamp});
  if (typeof result!=="string" && result.status==="IMPORTADA") {
    for (const path of ["/admin/fichas","/admin/fichas/"+result.id,"/p/"+result.slug,"/producto/"+result.slug])
      revalidatePath(path);
  }
  return result;
}
