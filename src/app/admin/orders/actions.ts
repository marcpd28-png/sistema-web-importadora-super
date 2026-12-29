"use server";

import { ManagementError, setManaged } from "@/lib/managed-orders";
import { prisma } from "@/lib/prisma";
import { changePaymentQueue, PaymentQueueError } from "@/lib/incomplete-payments";
import { getMessageCenterSession, requireAdmin } from "@/lib/auth";
import { reviewOrder, OrderReviewError } from "@/lib/order-review";
import { revalidatePath } from "next/cache";

type Payment = Parameters<typeof reviewOrder>[1]["payment"];
async function review(orderId: string, action: Parameters<typeof reviewOrder>[1]["action"], note?: string, payment?: Payment) {
  const actor = await requireAdmin();
  try {
    await reviewOrder(prisma, { orderId, actorId: actor.userId, action, note, payment });
  } catch (error) {
    if (error instanceof OrderReviewError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/orders");
  revalidatePath("/admin/mensajes/astra/ventas");
  revalidatePath(`/admin/orders/${orderId}`);
  return { ok: true as const };
}

export async function approveOrderAction(orderId: string, note?: string, payment?: Payment) {
  return review(orderId, "PAYMENT_CONFIRMED", note, payment);
}
export async function cancelOrderAction(orderId: string, note?: string) { return review(orderId, "CANCELED", note); }
export async function markShippedAction(orderId: string, note?: string) { return review(orderId, "SHIPPED", note); }
export async function markDeliveredAction(orderId: string, note?: string) { return review(orderId, "DELIVERED", note); }
export async function saveAdminNotesAction(orderId: string, note: string) { return review(orderId, "NOTE", note); }

export async function manageShipmentAction(orderId: string, undoId: string | null) {
  const actor = await requireAdmin();
  try {
    await setManaged(prisma, actor.userId, orderId, undoId);
  } catch (error) {
    if (error instanceof ManagementError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/orders");
  revalidatePath("/admin/orders/" + orderId);
  return {error:null};
}

export async function movePaymentAction(data: unknown) {
  const actor = await getMessageCenterSession();
  if (!actor) return { error: "Inicia sesión nuevamente." };
  try {
    await changePaymentQueue(prisma, actor, data);
  } catch (error) {
    if (error instanceof PaymentQueueError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/orders");
  revalidatePath("/asesor/abonos");
  revalidatePath("/admin/mensajes/astra/ventas");
  return { error: null };
}
