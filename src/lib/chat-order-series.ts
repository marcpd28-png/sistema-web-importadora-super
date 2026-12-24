import type { Prisma } from "@prisma/client";
import type { Answer } from "./astra-chat-cart";
import { formatChatOrder } from "./chat-order-code";

// Called under the originating chat's transaction lock. The shared PostgreSQL
// sequence allocates safely across channels, concurrent workers and restarts.
export async function reserveChatOrderCode(tx: Prisma.TransactionClient, source: string) {
  const existing = await tx.chatOrderCode.findUnique({where:{source}});
  const row = existing ?? await tx.chatOrderCode.create({data:{source}});
  return formatChatOrder(row.serial);
}

export async function numberChatSummary(tx: Prisma.TransactionClient, answer: Answer, source: string, previous?: string) {
  const order = answer.cart.webOrder;
  if (answer.kind !== "summary" || !order || !order.number.startsWith("P-") || order.number === previous) return;
  const original = order.number;
  const number = previous && !previous.startsWith("P-") ? previous : await reserveChatOrderCode(tx, source);
  answer.cart.webOrder = {...order,number};
  answer.text = answer.text.replaceAll(original,number);
}
