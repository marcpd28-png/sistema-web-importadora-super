"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireMessagingOwner } from "@/lib/auth";
import { redirect } from "next/navigation";
import { z } from "zod";

const templateSchema = z.object({
  id: z.string().max(80),
  name: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{1,40}$/),
  content: z.string().trim().min(1).max(1000),
  category: z.string().trim().max(60),
  isActive: z.boolean(),
});

export async function saveTemplateAction(formData: FormData) {
  await requireMessagingOwner();
  const form = templateSchema.safeParse({
    id: formData.get("id") || "", name: String(formData.get("name") || "").replace(/^\//, ""),
    content: formData.get("content"), category: formData.get("category"), isActive: formData.get("active") === "on",
  });
  if (!form.success) redirect("/admin/mensajes/plantillas?error=invalid");
  const { id, ...data } = form.data;
  const other = await prisma.messageTemplate.findFirst({ where: { name: data.name, id: { not: id } }, select: { id: true } });
  if (other) redirect("/admin/mensajes/plantillas?error=duplicate");
  if (id) await prisma.messageTemplate.updateMany({ where: { id }, data });
  else await prisma.messageTemplate.create({ data });
  redirect("/admin/mensajes/plantillas?saved=1");
}

export async function deleteTemplateAction(formData: FormData) {
  await requireMessagingOwner();

  const id = formData.get("id") as string;
  if (!id) return;
  await prisma.messageTemplate.delete({ where: { id } });
  revalidatePath("/admin/mensajes/plantillas");
}
