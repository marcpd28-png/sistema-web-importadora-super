import { activeCustomerChats } from "@/lib/web-inbox";
import { getMessageCenterSession } from "@/lib/auth";
import { advisorConversationScope } from "@/lib/conversation-assignment";
import { prisma } from "@/lib/prisma";
import { adminReviewQueue, advisorReviewScope, reviewQueue } from "@/lib/payment-queues";

export async function GET() {
  const session = await getMessageCenterSession();
  if (!session) return Response.json({ error: "No autorizado." }, { status: 403 });
  const [rows, corrections, paymentReviews] = await Promise.all([
    prisma.conversation.groupBy({
      by: ["channel"],
      where: {
        ...(session.role === "ASESOR" ? advisorConversationScope(session.userId) : {}),
        channel: { not: "TELEGRAM" },
        unreadCount: { gt: 0 },
        AND: [activeCustomerChats],
        NOT: { contact: { is: { externalId: { startsWith: "SIMULATOR:" } } } },
      },
      _sum: { unreadCount: true },
    }),
    session.role === "ADMIN" ? prisma.superBotCorrection.count({ where: { status: "PENDING",channel:{in:["messenger","tiktok"]} } }) : 0,
    session.role === "ADMIN" ? prisma.order.count({ where: adminReviewQueue })
      : prisma.$transaction(async tx => (await advisorReviewScope(tx, session.userId, reviewQueue)).length,
          { isolationLevel: "RepeatableRead" }),
  ]);
  return Response.json({
    corrections,
    paymentReviews,
    total: rows.reduce((sum, row) => sum + (row._sum.unreadCount ?? 0), 0),
    whatsapp: rows.find(row => row.channel === "WHATSAPP")?._sum.unreadCount ?? 0,
    web: rows.find(row => row.channel === "WEB")?._sum.unreadCount ?? 0,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
