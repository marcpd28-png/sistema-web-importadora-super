import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await getMessageCenterSession();
  if (!session) return Response.json({ error: "No autorizado." }, { status: 403 });
  const attempts = await prisma.webCallAttempt.findMany({
    where: {
      answeredAt: null,
      OR: [{ endedAt: { not: null } }, { missedAfter: { lte: new Date() } }],
      ...(session.role === "ASESOR" ? { conversation: {
        OR: [
          { assignedUserId: session.userId },
          { assignedUserId: null, botEnabled: false, status: "REQUIERE_ASESOR" },
        ],
      } } : {}),
    },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 100,
    select: { id: true, conversationId: true, video: true, startedAt: true,
      conversation: { select: { contact: { select: { name: true, phone: true } } } } },
  });
  return Response.json(attempts, { headers: { "Cache-Control": "private, no-store" } });
}
