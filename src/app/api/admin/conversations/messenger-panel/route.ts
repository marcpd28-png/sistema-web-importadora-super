import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";

const id = z.string().regex(/^\d{1,32}$/);
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const denied = () => reply({ error: "Conversación no disponible." }, 403);
async function scope(conversationId: string) {
  const session = await getMessageCenterSession();
  if (!session || !id.safeParse(conversationId).success) return;
  try {
    await requireSocialQueueAccess(session, "messenger", conversationId);
  } catch {
    return;
  }
  return {
    id: "messenger-note:" + session.userId + ":" + conversationId,
    channel: "MESSENGER",
    conversationId,
    kind: "note",
    ownerId: session.userId,
  };
}
export async function GET(request: Request) {
  const key = await scope(new URL(request.url).searchParams.get("chat") ?? "");
  if (!key) return denied();
  const [note, orders, queue] = await Promise.all([
    prisma.advisorTool.findFirst({ where: key, select: { body: true } }),
    prisma.astraSale.findMany({
      where: {
        channel: key.channel,
        conversationId: key.conversationId,
        order: { isTest: false, currencySymbol: "PEN" },
      },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: {
        orderId: true,
        reportedMethod: true,
        paymentReportedAt: true,
        handoff: { select: { kind: true, closedAt: true } },
        order: {
          select: {
            orderNumber: true,
            status: true,
            total: true,
            items: {
              select: { code: true, name: true, quantity: true, total: true },
            },
          },
        },
      },
    }),
    prisma.socialAdvisorQueue.findUnique({
      where: {
        channel_conversationId: {
          channel: "messenger",
          conversationId: key.conversationId,
        },
      },
      select: { advisor: { select: { name: true } } },
    }),
  ]);
  if (key.ownerId !== (await scope(key.conversationId))?.ownerId)
    return denied();
  return reply({
    note: note?.body ?? "",
    advisor: queue?.advisor?.name,
    orders: orders.map(
      ({ orderId, order, handoff, paymentReportedAt, reportedMethod }) => ({
        id: orderId,
        number: order.orderNumber,
        total: Math.round(Number(order.total) * 100),
        status: order.status,
        review: paymentReportedAt ? (reportedMethod ? "Cliente indica " + reportedMethod : "Abono") : null,
        shipping: handoff?.kind === "shipping" && !handoff.closedAt,
        items: order.items.map((item) => ({
          ...item,
          total: Math.round(Number(item.total) * 100),
        })),
      }),
    ),
  });
}
const input = z
  .object({ chat: id, note: z.string().trim().max(2500) })
  .strict();
export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return denied();
  const data = input.safeParse(await request.json().catch(() => null));
  if (!data.success) return reply({ error: "Nota inválida." }, 400);
  const key = await scope(data.data.chat);
  if (!key) return denied();
  const body = data.data.note;
  if (body)
    await prisma.advisorTool.upsert({
      where: { id: key.id },
      create: { ...key, label: "Nota interna", body },
      update: { body },
    });
  else await prisma.advisorTool.deleteMany({ where: key });
  return reply({ ok: true });
}
