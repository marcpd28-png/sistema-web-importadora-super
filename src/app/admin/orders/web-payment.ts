"use server";

import { getMessageCenterSession } from "@/lib/auth";
import { paymentChannel } from "@/lib/advisor-payment";
import { prisma } from "@/lib/prisma";
import { listChatPayments, OrderReviewError, reviewChatPayment } from "@/lib/order-review";
import { revalidatePath } from "next/cache";

export async function pendingChatPayments(conversationId: string, channel: string) {
  const parsed = paymentChannel.safeParse(channel);
  if (!parsed.success) return [];
  const actor = await getMessageCenterSession();
  if (actor?.role !== "ASESOR" || typeof conversationId !== "string" || !conversationId) return [];
  return listChatPayments(prisma, actor.userId, conversationId, parsed.data);
}

export async function closeChatSale(data: unknown) {
  const actor = await getMessageCenterSession();
  if (actor?.role !== "ASESOR") return {error:"Inicia sesión como asesora asignada."};
  try {
    await reviewChatPayment(prisma, actor.userId, data);
  } catch (e) {
    if (e instanceof OrderReviewError) return {error:e.message};
    throw e;
  }
  revalidatePath("/admin/orders");
  revalidatePath("/asesor/abonos");
  revalidatePath("/admin/mensajes/astra/ventas");
  return {error:null};
}
