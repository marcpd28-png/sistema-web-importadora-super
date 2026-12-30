import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { saveDeskPanelCollapsed, saveDeskTabOrder } from "@/lib/desk-panel-preference";
import { isDeskTabOrder, type DeskTab } from "@/lib/desk-tab-order";
import { isAdvisorConversationAccessible } from "@/lib/messages-service";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";
import {
  officialCard,
  readPaymentCard,
  sheetVersion,
  issuePaymentSheet,
  sheetOrder,
} from "@/lib/astra-payment-sheet";
import { lockWebChat, notifyWebChat } from "@/lib/web-chat";

const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const fail = (error: string, status = 400) => reply({ error }, status);
export async function GET(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return fail("Sin acceso", 403);
  const mode = new URL(request.url).searchParams.get("mode");
  const ownerId = session.userId;
  if (mode === "sales") {
    const since = new Date(Date.now() - 30 * 86400000);
    const users = await prisma.user.findMany({
      where: {
        role: "ASESOR",
        ...(session.role === "ASESOR" ? { id: ownerId } : {}),
      },
      select: { id: true, name: true },
    });
    const sales = await prisma.astraSale.findMany({
      where: {
        advisorAtOrder: { in: users.map((u) => u.id) },
        order: { isTest: false, currencySymbol: "PEN" },
        OR: [
          { createdAt: { gte: since }, order: { status: "PENDING" } },
          {
            confirmedAt: { gte: since },
            settlementKey: { not: null },
            attribution: "ASSISTED",
            order: { status: { in: ["PAID", "SHIPPED", "DELIVERED"] } },
          },
        ],
      },
      select: {
        advisorAtOrder: true,
        paymentReportedAt: true,
        order: { select: { total: true, status: true } },
      },
    });
    return reply(
      users.map((u) => {
        const rows = sales.filter((s) => s.advisorAtOrder === u.id);
        const paid = rows.filter((s) => s.order.status !== "PENDING");
        return {
          name: u.name,
          paid: paid.length,
          total: paid.reduce(
            (a, s) => a + Math.round(Number(s.order.total) * 100),
            0,
          ),
          review: rows.filter(
            (s) => s.order.status === "PENDING" && s.paymentReportedAt,
          ).length,
          pending: rows.filter(
            (s) => s.order.status === "PENDING" && !s.paymentReportedAt,
          ).length,
        };
      }),
    );
  }
  if (mode === "due")
    return reply(
      await prisma.advisorTool.count({
        where: { ownerId, kind: "reminder", dueAt: { lte: new Date() } },
      }),
    );
  return reply(
    await prisma.advisorTool.findMany({
      where: { ownerId, kind: mode === "reminder" ? "reminder" : "template" },
      orderBy: [{ dueAt: "asc" }, { label: "asc" }],
      select: {
        id: true,
        label: true,
        body: true,
        dueAt: true,
        channel: true,
        conversationId: true,
      },
    }),
  );
}
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const chat = z.object({
  channel: z.enum(["WEB", "WHATSAPP", "MESSENGER"]),
  conversationId: id,
});
const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("customer-tabs"), viewerId: z.string(), order: z.custom<DeskTab[]>(isDeskTabOrder) }).strict(),
  z.object({ kind: z.literal("customer-panel"), viewerId: z.string(), collapsed: z.boolean() }).strict(),
  z.object({ kind: z.literal("delete"), id }),
  z.object({
    kind: z.literal("template"),
    id: id.optional(),
    label: z.string().trim().min(1).max(55),
    body: z.string().trim().min(1).max(900),
  }),
  chat.extend({
    kind: z.literal("reminder"),
    label: z.string().trim().min(1).max(100),
    body: z.string().trim().max(240),
    dueAt: z.string().datetime(),
  }),
  chat.extend({ kind: z.literal("payment"), confirmed: z.literal(true), version: z.string().regex(/^[a-f0-9]{64}$/).default(sheetVersion) }),
]);
export async function POST(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return fail("Sin acceso", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return fail("Formato no válido");
  const input = action.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail("Revisa los datos.");
  const a = input.data,
    ownerId = session.userId;
  if (a.kind === "customer-panel" || a.kind === "customer-tabs") {
    // A tab left open before switching accounts must not change the new user's preference.
    if (a.viewerId !== ownerId) return fail("La sesión ha cambiado.", 403);
    if (a.kind === "customer-tabs") await saveDeskTabOrder(ownerId, a.order);
    else await saveDeskPanelCollapsed(ownerId, a.collapsed);
    return reply({ ok: true });
  }
  if (a.kind === "delete")
    return reply(
      await prisma.advisorTool.deleteMany({ where: { ownerId, id: a.id } }),
    );
  if (a.kind === "template") {
    const { id, ...data } = a;
    if (id)
      return reply(
        await prisma.advisorTool.updateMany({
          where: { id, ownerId, kind: a.kind },
          data,
        }),
      );
    await prisma.advisorTool.create({ data: { ...data, ownerId } });
    return reply({ ok: true });
  }
  const { channel, conversationId } = a;
  if (channel === "MESSENGER") {
    if (!/^\d+$/.test(conversationId)) return fail("Chat inválido");
    try {
      await requireSocialQueueAccess(session, "messenger", conversationId);
    } catch {
      return fail("Chat no disponible", 403);
    }
  } else if (
    session.role === "ASESOR" &&
    !(await isAdvisorConversationAccessible(conversationId, ownerId, channel))
  )
    return fail("Chat no disponible", 403);
  if (a.kind === "reminder") {
    const dueAt = new Date(a.dueAt);
    if (+dueAt <= Date.now()) return fail("Elige una hora futura.");
    await prisma.advisorTool.create({ data: { ...a, dueAt, ownerId } });
    return reply({ ok: true });
  }
  const pending = await prisma.astraSale.findMany({
    where: {
      channel,
      conversationId,
      order: { status: "PENDING", isTest: false },
    },
    select: {
      paymentReportedAt: true,
      order: { select: { orderNumber: true } },
      handoff: { select: { closedAt: true } },
    },
    take: 2,
  });
  if (pending.length > 1)
    return fail("Hay varios pedidos pendientes en este chat. Revisa cuál sigue vigente antes de enviar el QR.");
  if (pending[0]?.paymentReportedAt)
    return fail("Ya se reportó un abono. Verifica el pago antes de enviar otro QR.");
  if (pending[0]?.handoff && !pending[0].handoff.closedAt)
    return fail("Falta confirmar el envío. Revisa el costo y el total antes de enviar el QR.");
  if (channel !== "WEB") {
    const card = await readPaymentCard(prisma, a.version);
    if (!card) return fail("Tarjeta no disponible. Vuelve a elegir una.", 409);
    return new Response(new Uint8Array(card.jpeg), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
      },
    });
  }
  const number = pending[0]?.order.orderNumber;
  if (!number)
    return fail("La web requiere un pedido pendiente con total confirmado.");
  const status = await prisma.$transaction(async (tx) => {
    const state = await lockWebChat(tx, conversationId);
    if (!state || state.assignedUserId !== ownerId || state.botEnabled)
      return "Toma el chat antes de enviar.";
    const sale = await sheetOrder(tx, conversationId, number);
    if (!sale) return "Verifica el pedido y el costo de envío.";
    const previous = await tx.chatMessage.findUnique({ where: { id: sale.id }, select: { metadata: true } });
    if (previous) {
      const meta = previous.metadata as { paymentCardName?: string; paymentFilename?: string } | null;
      return "El pedido " + number + " ya tiene la tarjeta " +
        (meta?.paymentCardName || officialCard.name) + " (" + (meta?.paymentFilename || officialCard.filename) + ").";
    }
    await issuePaymentSheet(
      tx,
      conversationId,
      sale.id,
      sale.original,
      new Date(),
      a.version,
    );
    return (await tx.chatMessage.findUnique({ where: { id: sale.id } }))
      ? null
      : "No se pudo enviar. Revisa la tarjeta y la configuración del canal.";
  });
  if (status) return fail(status);
  notifyWebChat(conversationId);
  return reply({ ok: true });
}
