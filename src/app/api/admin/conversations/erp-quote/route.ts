import { z } from "zod";
import { chatOrderCode } from "@/lib/chat-order-code";
import { getMessageCenterSession, type SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { quoteResult, registerChatQuote } from "@/lib/chat-quote-registration";
import { deskPrefix, deskQuoteId, privateHeaders as headers } from "@/lib/erp-quote-document";
import { assertSocialOwner } from "@/lib/social-control";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";
import { socialConversationDisplayName } from "@/lib/social-inbox";
import { verifyOrder, WebOrderConflict } from "@/lib/web-order-service";
import { prepareOrderDocument } from "@/lib/web-order-erp-quote";
import { requireWebSession } from "@/lib/web-chat";

const destination = z.object({
  channel: z.enum(["WEB", "WHATSAPP", "MESSENGER"]),
  conversationId: z.string().min(1).max(150),
});
const lines = z
  .array(
    z
      .object({
        code: z.string().trim().min(1).max(64),
        quantity: z.number().int().min(1).max(2147483647),
        priceCents: z.number().int().min(1).max(9999999999),
      })
      .strict(),
  )
  .min(1)
  .max(10)
  .refine((rows) => new Set(rows.map((r) => r.code)).size === rows.length);
const input = z.union([
  destination.extend({ items: lines }).strict(),
  destination.extend({ channel: z.literal("WEB"), order: z.string().regex(chatOrderCode) }).strict(),
]);
type Chat = z.infer<typeof destination>;
const fail = (error: string, status = 403) => Response.json({ error }, { status, headers });

async function recipient({ channel, conversationId }: Chat, session: SessionUser) {
  if (channel === "MESSENGER") {
    await requireSocialQueueAccess(session, "messenger", conversationId);
    const chat = await assertSocialOwner(session, "messenger", conversationId);
    return { name: socialConversationDisplayName(chat, "messenger").slice(0, 180), phone: "" };
  }
  const chat = await prisma.conversation.findFirst({
    where: {
      id: conversationId,
      channel,
      assignedUserId: session.userId,
      botEnabled: false,
    },
    select: { contact: { select: { name: true, phone: true, externalId: true } } },
  });
  if (!chat || chat.contact.externalId?.startsWith("SIMULATOR:")) return null;
  if (channel === "WEB") await requireWebSession(conversationId);
  const name = chat.contact.name.replace(/\s*· WEB-[A-F0-9]{10}$/i, "").trim();
  return { name: name.slice(0, 180) || "Cliente", phone: (chat.contact.phone || "").slice(0, 32) };
}

export async function GET(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return fail("No autorizado.");
  const parsed = destination.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return fail("Chat no válido.", 400);
  const chat = parsed.data;
  if (!(await recipient(chat, session).catch(() => null)))
    return fail("Toma el chat para consultar sus cotizaciones.");
  const orders =
    chat.channel === "WEB"
      ? await prisma.astraSale.findMany({
          where: { ...chat, requestErpQuote: true, order: { isTest: false } },
          select: {
            orderId: true,
            paymentReportedAt: true,
            confirmedAt: true,
            order: { select: { orderNumber: true, total: true, status: true } },
            handoff: { select: { closedAt: true, kind: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 15,
        })
      : [];
  const quotes = await prisma.quote.findMany({
    where: {
      OR: [{ id: { startsWith: deskPrefix(chat) } }, { id: { in: orders.map((o) => "web-order-" + o.orderId) } }],
    },
    select: { id: true, quoteNumber: true, erpExternalId: true, total: true, status: true, updatedAt: true },
    orderBy: { createdAt: "desc" },
    take: 15,
  });
  const documents = quotes
    .filter((q) => q.quoteNumber && q.erpExternalId)
    .map((q) => ({ id: q.id, number: q.quoteNumber, total: Number(q.total) }));
  const pending = orders.flatMap((o) => {
    const quote = quotes.find((q) => q.id === "web-order-" + o.orderId);
    if (
      quote?.erpExternalId ||
      !o.order.orderNumber ||
      o.order.status !== "PENDING" ||
      o.paymentReportedAt ||
      o.confirmedAt
    )
      return [];
    const blocked =
      o.handoff?.kind === "shipping" && !o.handoff.closedAt
        ? "Falta confirmar el envío."
        : quote && quote.status !== "ERROR"
          ? "Revisar en el ERP antes de repetir."
          : "";
    return [{ order: o.order.orderNumber, total: Number(o.order.total), blocked }];
  });
  return Response.json({ documents, pending }, { headers });
}

export async function POST(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  if (
    !origin ||
    origin.host !== request.headers.get("host") ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return fail("Solicitud inválida.");
  const session = await getMessageCenterSession();
  if (!session) return fail("No autorizado.");
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Comprueba productos y cantidades.", 400);
  const data = parsed.data;
  const customer = await recipient(data, session).catch(() => null);
  if (!customer) return fail("Toma el chat antes de generar el PDF.");
  try {
    if ("order" in data) {
      const row = await prepareOrderDocument(data.conversationId, data.order, { agent: session.userId });
      if (!row) return fail("No se encontró este pedido en la conversación.", 404);
      return Response.json(quoteResult(row), { headers });
    }
    const totalCents = data.items.reduce((sum, line) => sum + line.quantity * line.priceCents, 0);
    const verified = await verifyOrder(
      prisma,
      {
        items: data.items.map((i) => ({ ...i, mode: "unit" as const, unitsPerBox: null })),
        delivery: "pickup",
        note: "",
        totalCents,
      },
      "",
    );
    const quote = await registerChatQuote({
      id: deskQuoteId(data, data.items),
      customer,
      assigned: session,
      note: "Cotización de productos. Envío previa cotización.",
      lines: verified.items.map((i) => ({
        code: i.code,
        name: i.name,
        quantity: i.quantity,
        priceCents: i.priceCents,
        tier: i.wholesale ? "MAYORISTA" : "UNIDAD",
      })),
    });
    return Response.json(quoteResult(quote), { headers });
  } catch (error) {
    return fail(
      error instanceof WebOrderConflict
        ? error.message
        : "No se pudo confirmar el documento. Revisa las cotizaciones de este chat antes de repetir.",
      409,
    );
  }
}
