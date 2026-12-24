import { Prisma } from "@prisma/client";
import { FacturadorClient, getFacturadorConfig, QuoteStockError } from "./facturador/client";
import { confirmQuotationResponse } from "./facturador/quotation-confirmation";
import type { FacturadorQuoteCustomer } from "./facturador/types";
import { prisma } from "./prisma";
import { quoteFields, registered } from "./erp-quote-document";

type Request = {
  id: string;
  customer: FacturadorQuoteCustomer;
  note: string;
  delivery?: string;
  assigned?: { name: string; email: string };
  lines: { code: string; quantity: number; name: string; priceCents: number; tier: string }[];
};

const select = { ...quoteFields, errorMessage: true };
const stockPrefix = "Stock insuficiente en el ERP para ";

// A unique local reservation precedes the only possible ERP POST. Only a stock
// rejection that occurred before posting is safe to retry with the same key.
export async function registerChatQuote({ id, customer, lines, note, delivery, assigned }: Request) {
  const read = () => prisma.quote.findUniqueOrThrow({ where: { id }, select });
  const existing = await prisma.quote.findUnique({ where: { id }, select });
  if (existing && !(existing.status === "ERROR" && existing.errorMessage?.startsWith(stockPrefix)))
    return existing;
  const products = await prisma.product.findMany({
    where: { code: { in: lines.map((i) => i.code) } },
    select: { id: true, code: true, externalId: true },
  });
  const catalog = new Map(products.map((p) => [p.code, p]));
  const total = lines.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
  if (!lines.length || !Number.isSafeInteger(total) || total <= 0 || total > 999999999999)
    throw Error("Importe no válido.");
  const orders = lines.map((line) => ({
    code: line.code,
    quantity: line.quantity,
    name: line.name.slice(0, 180),
    unitPrice: line.priceCents / 100,
    total: (line.quantity * line.priceCents) / 100,
    tierLabel: line.tier,
    externalId: catalog.get(line.code)?.externalId,
    productId: catalog.get(line.code)?.id,
  }));
  if (existing) {
    const retry = await prisma.quote.updateMany({
      where: {
        id,
        status: "ERROR",
        updatedAt: existing.updatedAt,
        errorMessage: existing.errorMessage,
        erpExternalId: null,
        quoteNumber: null,
      },
      data: { status: "PENDING", errorMessage: null },
    });
    if (!retry.count) return read();
  } else {
    try {
      await prisma.quote.create({
        data: {
          id,
          customerName: customer.name,
          customerPhone: customer.phone,
          customerEmail: customer.email,
          customerAddress: customer.address,
          currencySymbol: "S/",
          note,
          deliveryType: delivery,
          assignedToName: assigned?.name,
          assignedToEmail: assigned?.email,
          total: total / 100,
          items: { create: orders },
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return read();
      throw e;
    }
  }
  try {
    const client = new FacturadorClient({ ...getFacturadorConfig(), maxRetries: 0, timeoutMs: 10000 });
    const result = await client.createQuotation({
      customer,
      items: orders,
      note,
      chatSource: id.startsWith("web-order-") ? "order" : "advisor",
    });
    const confirmed = confirmQuotationResponse(result.response);
    return await prisma.quote.update({
      where: { id },
      data: {
        status: "ERP_REGISTERED",
        erpExternalId: confirmed.externalId,
        quoteNumber: confirmed.quoteNumber,
        erpCustomerId: result.customerId,
        erpCustomerMode: result.customerMode,
        errorMessage: null,
      },
      select,
    });
  } catch (error) {
    const stock = error instanceof QuoteStockError;
    await prisma.quote.updateMany({
      where: { id, status: "PENDING", erpExternalId: null },
      data: {
        status: stock ? "ERROR" : "IN_REVIEW",
        errorMessage: stock
          ? error.message
          : "El ERP no confirmó la cotización. Comprueba el documento antes de repetir la solicitud.",
      },
    });
    return read();
  }
}

export function quoteResult(row: Awaited<ReturnType<typeof registerChatQuote>>) {
  if (registered(row)) return { status: "ERP_REGISTERED", number: row.quoteNumber, id: row.id };
  if (row.status === "PENDING" && Date.now() - +row.updatedAt < 120000) return { status: "PENDING" };
  if (row.status === "ERROR" && row.errorMessage?.startsWith(stockPrefix))
    return { status: "ERROR", error: row.errorMessage };
  return {
    status: "IN_REVIEW",
    error: "Cotización en revisión. Comprueba el registro en el ERP antes de repetir el pedido.",
  };
}
