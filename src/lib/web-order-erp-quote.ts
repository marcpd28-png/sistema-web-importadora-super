import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { FacturadorClient, getFacturadorConfig } from "./facturador/client";
import { confirmQuotationResponse } from "./facturador/quotation-confirmation";
import { canReadPaymentSheet } from "./web-order-service";
import { webIdentity } from "./web-inbox";
import { readBounded } from "./astra-media-files";

const quoteStatus = { status: true, quoteNumber: true, erpExternalId: true, updatedAt: true } as const;

async function findOrder(session: string, number: string) {
  return prisma.order.findFirst({
    where: {
      orderNumber: number, isTest: false,
      astraSale: { channel: "WEB", requestErpQuote: true, conversationId: webIdentity(session, "").conversationId },
    },
    include: { items: true, astraSale: { select: { shippingCents: true } } },
  });
}

export async function registerWebOrderQuote(session: string, number: string) {
  const order = await findOrder(session, number);
  if (!order) return null;
  const id = "web-order-" + order.id;
  const existing = await prisma.quote.findUnique({ where: { id }, select: quoteStatus });
  if (existing) return existing;
  if (!await canReadPaymentSheet(session, number)) return null;
  const freight = order.astraSale?.shippingCents ?? 0;
  const productTotal = order.items.reduce((sum, line) => sum + Math.round(Number(line.total) * 100), 0);
  if (!order.items.length || !productTotal || productTotal + freight !== Math.round(Number(order.total) * 100))
    return null;
  const customer = {
    name: order.customerName, phone: order.customerPhone, email: order.customerEmail,
    address: order.customerAddress,
  };
  const note = "Pedido web " + number + (freight ? ". El flete de S/ " + (freight / 100).toFixed(2) +
    " figura por separado. Total del pedido con envío S/ " + Number(order.total).toFixed(2) + "." : ".");
  // Reserve exactly one quote per order before an ERP write. A timeout can
  // mean the ERP saved it, so a retry must read the reservation instead.
  try {
    await prisma.quote.create({ data: {
      id, customerName: customer.name, customerPhone: customer.phone, customerEmail: customer.email,
      customerAddress: customer.address, currencySymbol: "S/", note, deliveryType: order.deliveryType,
      total: (productTotal / 100).toFixed(2),
      items: { create: order.items.map(line => ({
        code: line.code, name: line.name, quantity: line.quantity, unitPrice: line.unitPrice,
        total: line.total, tierLabel: line.tierLabel || "UNIDAD", productId: line.productId,
      })) },
    } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    return prisma.quote.findUnique({ where: { id }, select: quoteStatus });
  }
  try {
    const products = await prisma.product.findMany({
      where: { code: { in: order.items.map(item => item.code) } }, select: { code: true, externalId: true },
    });
    const external = new Map(products.map(item => [item.code, item.externalId]));
    const client = new FacturadorClient({ ...getFacturadorConfig(), maxRetries: 0, timeoutMs: 10_000 });
    const result = await client.createQuotation({ customer, note, items: order.items.map(line => ({
      code: line.code, name: line.name, quantity: line.quantity, unitPrice: Number(line.unitPrice),
      externalId: external.get(line.code),
    })) });
    const confirmed = confirmQuotationResponse(result.response);
    return prisma.quote.update({ where: { id }, data: {
      status: "ERP_REGISTERED", erpExternalId: confirmed.externalId, quoteNumber: confirmed.quoteNumber,
      erpCustomerId: result.customerId, erpCustomerMode: result.customerMode,
    }, select: quoteStatus });
  } catch {
    return prisma.quote.update({ where: { id }, data: {
      status: "IN_REVIEW", errorMessage: "Revisar el pedido en el ERP mediante su código antes de repetir la cotización.",
    }, select: quoteStatus });
  }
}

export async function webOrderQuotePDF(session: string, number: string) {
  const order = await findOrder(session, number);
  if (!order) return null;
  const quote = await prisma.quote.findUnique({ where: { id: "web-order-" + order.id }, select: quoteStatus });
  if (quote?.status !== "ERP_REGISTERED" || !quote.erpExternalId || !/^[\w-]{1,120}$/.test(quote.erpExternalId)) return null;
  const erp = getFacturadorConfig();
  const origin = new URL(erp.baseUrl).origin;
  const response = await fetch(origin + "/print/quotation/" + encodeURIComponent(quote.erpExternalId) + "/a4", {
    headers: { Authorization: "Bearer " + erp.token }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const bytes = await readBounded(response, 12 * 1024 * 1024);
  return bytes.subarray(0, 5).toString("ascii") === "%PDF-" ? bytes : null;
}
