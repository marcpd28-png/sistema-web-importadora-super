"use server";

import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { listWebPayments, OrderReviewError, reviewWebPayment } from "@/lib/order-review";
import { revalidatePath } from "next/cache";

export async function pendingWebPayments(conversationId: string) {
  const actor = await getMessageCenterSession();
  if (actor?.role !== "ASESOR" || typeof conversationId !== "string" || !conversationId) return [];
  return listWebPayments(prisma, actor.userId, conversationId);
}

export async function closeWebSale(data: unknown) {
  const actor = await getMessageCenterSession();
  if (actor?.role !== "ASESOR") return {error:"Inicia sesión como asesora asignada."};
  try {
    await reviewWebPayment(prisma, actor.userId, data);
  } catch (e) {
    if (e instanceof OrderReviewError) return {error:e.message};
    throw e;
  }
  revalidatePath("/admin/orders");
  revalidatePath("/admin/mensajes/astra/ventas");
  return {error:null};
}
