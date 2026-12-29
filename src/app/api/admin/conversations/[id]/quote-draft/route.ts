import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ownsPaymentChat, paymentChannel, type PaymentChannel } from "@/lib/advisor-payment";
import { salesGuard } from "@/lib/astra-eligibility";
import { getMessageCenterSession } from "@/lib/auth";
import { quoteResult, registerChatQuote } from "@/lib/chat-quote-registration";
import { revisionQuoteId, privateHeaders as headers, registered } from "@/lib/erp-quote-document";
import { getPublicProductName } from "@/lib/product-name";
import { prisma } from "@/lib/prisma";
import { quoteDocumentPath } from "@/lib/quote-document";
import { buildProductSearchWhere, buildSellableProductWhere } from "@/lib/store-shared";
import {
  advisorQuoteDraft, advisorQuoteItems, maxAdvisorQuoteLines, type AdvisorQuoteEditorData,
} from "@/lib/web-advisor-quote";
import { lockWebChat } from "@/lib/web-chat";
import { storedWebOrder } from "@/lib/web-order";
import { verifyOrder, WebOrderConflict } from "@/lib/web-order-service";

type Context = { params: Promise<{ id: string }> };
const receiptId = z.string().regex(/^(?:shop:[a-z0-9_-]+:0|[a-f0-9]{64})$/i).max(180);
const version = z.uuid().nullable();
const update = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), receiptId, version, items: advisorQuoteItems }).strict(),
  z.object({
    action: z.literal("generate"), receiptId, version: z.uuid(),
    prices: z.array(z.number().int().min(1).max(9999999999)).min(1).max(maxAdvisorQuoteLines),
  }).strict(),
]);
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const owned = (id: string, userId: string) =>
  ({ id, channel: "WEB", assignedUserId: userId, botEnabled: false, status: { not: "CERRADO" } }) as const;

async function source(db: Prisma.TransactionClient, id: string, receipt: string, channel: PaymentChannel) {
  const [sale, message] = await Promise.all([
    db.astraSale.findFirst({
      where: { channel, conversationId: id, receiptId: receipt, order: { isTest: false } },
      select: {
        orderId: true, advisorQuoteDraft: true,
        order: { select: { orderNumber: true, customerName: true, customerPhone: true } },
      },
    }),
    channel !== "WEB" ? db.astraCheckout.findFirst({
      where: { id: receipt, conversationId: id, channel, kind: "pay" }, select: { payload: true },
    }) : db.chatMessage.findFirst({
      where: { id: receipt, conversationId: id, direction: "INBOUND", senderType: "CUSTOMER",
        OR: [{ status: null }, { status: { notIn: ["deleted", "failed"] } }] },
      select: { metadata: true },
    }),
  ]);
  const original = storedWebOrder(message && ("payload" in message ? message.payload : message.metadata));
  if (!sale || !original || original.number !== sale.order.orderNumber) return null;
  const draft = advisorQuoteDraft.safeParse(sale.advisorQuoteDraft).data;
  return { sale, original, draft };
}

async function products(filter: Prisma.ProductWhereInput, take: number) {
  const rows = await prisma.product.findMany({
    where: { AND: [buildSellableProductWhere(), salesGuard, filter] },
    select: { code: true, name: true, stockUnits: true, unitPrice: true, wholesalePrice: true,
      wholesaleMinQty: true, boxPrice: true, unitsPerBox: true },
    orderBy: { code: "asc" }, take,
  });
  return rows.map(p => ({
    ...p, name: getPublicProductName(p.name), unitPrice: Number(p.unitPrice),
    wholesalePrice: p.wholesalePrice === null ? null : Number(p.wholesalePrice),
    boxPrice: p.boxPrice === null ? null : Number(p.boxPrice),
  }));
}

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const session = await getMessageCenterSession();
  const query = new URL(request.url).searchParams;
  const channel = paymentChannel.safeParse(query.get("channel") ?? "WEB").data;
  if (!session || !channel || !(channel === "WEB"
      ? await prisma.conversation.findFirst({ where: owned(id, session.userId), select: { id: true } })
      : await ownsPaymentChat(prisma, channel, id, session.userId)))
    return fail("Toma el chat para editar la cotización.", 403);
  const receipt = receiptId.safeParse(query.get("receiptId"));
  if (!receipt.success) return fail("Pedido inválido.", 400);
  const base = await source(prisma, id, receipt.data, channel);
  if (!base) return fail("No se encontró este pedido en la conversación.", 404);
  const q = query.get("q")?.trim();
  if (q !== undefined) {
    if (q.length < 2 || q.length > 100 || q.split(/\s+/).length > 12)
      return fail("Busca por código o nombre del producto.", 400);
    const exact = await products({ code: { equals: q, mode: "insensitive" } }, 1);
    const filter = buildProductSearchWhere(q);
    return Response.json(exact.length || !filter ? exact : await products(filter, 8), { headers });
  }
  const { draft, original } = base;
  const items = draft?.items ?? original.items.map(({ code, mode, quantity }) => ({ code, mode, quantity }));
  const [catalog, quote] = await Promise.all([
    products({ code: { in: items.map(item => item.code) } }, items.length),
    draft ? prisma.quote.findUnique({ where: { id: revisionQuoteId({ channel, conversationId: id }, draft.version) } }) : null,
  ]);
  const sent = channel === "WEB" && registered(quote) && await prisma.chatMessage.findFirst({
    where: { conversationId: id, direction: "OUTBOUND", messageType: "DOCUMENT", mediaUrl: quoteDocumentPath(quote.id),
      status: { in: ["sent", "read"] } }, select: { id: true },
  });
  const data: AdvisorQuoteEditorData = {
    number: original.number, version: draft?.version ?? null, items, products: catalog,
    ...(registered(quote) ? { document: { id: quote.id, number: quote.quoteNumber, total: Number(quote.total), sent: !!sent } }
      : quote ? { generationStatus: quoteResult(quote).error || "El ERP está procesando el documento." } : {}),
  };
  return Response.json(data, { headers });
}

export async function POST(request: Request, { params }: Context) {
  const origin = URL.parse(request.headers.get("origin") || "");
  if (!origin || origin.host !== request.headers.get("host") ||
      !request.headers.get("content-type")?.startsWith("application/json")) return fail("Solicitud inválida.", 403);
  const session = await getMessageCenterSession();
  if (!session) return fail("No autorizado.", 403);
  const parsed = update.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Revisa los productos y las cantidades.", 400);
  const { id } = await params;
  const input = parsed.data;
  const channel = paymentChannel.safeParse(new URL(request.url).searchParams.get("channel") ?? "WEB").data;
  if (!channel) return fail("Canal inválido.", 400);
  try {
    const result = await prisma.$transaction(async tx => {
      const state = channel === "WEB" ? await lockWebChat(tx, id) : null;
      if (channel === "WEB" ? !state || state.assignedUserId !== session.userId || state.botEnabled || state.status === "CERRADO"
          : !await ownsPaymentChat(tx, channel, id, session.userId, true))
        throw new WebOrderConflict("Toma el chat para editar la cotización.");
      const base = await source(tx, id, input.receiptId, channel);
      if (!base) throw new WebOrderConflict("No se encontró este pedido en la conversación.");
      const { draft, sale, original } = base;
      if (input.action === "save" && draft && JSON.stringify(draft.items) === JSON.stringify(input.items))
        return { version: draft.version };
      if ((draft?.version ?? null) !== input.version)
        throw new WebOrderConflict("El borrador cambió. Vuelve a abrirlo para ver la última versión.");
      if (input.action === "save") {
        const next = { version: randomUUID(), items: input.items };
        await tx.astraSale.update({ where: { orderId: sale.orderId }, data: { advisorQuoteDraft: next } });
        return { version: next.version };
      }
      if (!draft) throw new WebOrderConflict("Guarda el borrador para generar el PDF.");
      const draftId = revisionQuoteId({ channel, conversationId: id }, draft.version);
      const existing = await tx.quote.findUnique({ where: { id: draftId } });
      if (existing) return { existing };
      if (draft.items.length !== input.prices.length || draft.items.some(item => item.mode === "box"))
        throw new WebOrderConflict("El PDF del ERP admite hasta " + maxAdvisorQuoteLines + " líneas en unidades.");
      const items = draft.items.map((item, index) => ({ ...item, unitsPerBox: null, priceCents: input.prices[index] }));
      const verified = await verifyOrder(tx, { items, delivery: "pickup", note: "",
        totalCents: items.reduce((sum, item) => sum + item.quantity * item.priceCents, 0) }, "");
      return { draftId, verified, original, customer: { name: sale.order.customerName, phone: sale.order.customerPhone } };
    });
    if ("version" in result) return Response.json(result, { headers });
    const quote = result.existing ?? await registerChatQuote({
      id: result.draftId,
      customer: result.customer,
      assigned: session,
      note: "Cotización de productos para el pedido " + result.original.number + ". Envío por cotizar.",
      lines: result.verified.items.map(item => ({
        code: item.code, name: item.name, quantity: item.quantity, priceCents: item.priceCents,
        tier: item.wholesale ? "MAYORISTA" : "UNIDAD",
      })),
    });
    if (!registered(quote))
      return fail(quoteResult(quote).error || "El ERP está procesando el PDF. Vuelve a abrir el borrador para consultar.", 409);
    return Response.json({ id: quote.id, number: quote.quoteNumber }, { headers });
  } catch (error) {
    return fail(error instanceof WebOrderConflict ? error.message : "No se pudo completar. Revisa la cotización antes de reintentar.", 409);
  }
}
