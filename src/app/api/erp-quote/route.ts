import { confirmQuotationResponse } from "@/lib/facturador/quotation-confirmation";
import { after, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { FacturadorClient, getFacturadorConfig } from "@/lib/facturador/client";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { downloadAndSaveQuotePdf } from "@/lib/pdf-sync";
import {
  normalizeQuoteLineInputs,
  prepareQuoteLines,
  QuoteLineValidationError,
} from "@/lib/quote-pricing";
import { getStoreSettings } from "@/lib/store";
import { buildPublicWhatsappHref } from "@/lib/utils";
import { buildMessengerReferral } from "@/lib/messenger-url";
import { buildQuoteMessengerHandoff, type QuoteHandoffRecord } from "@/lib/quote-messenger-handoff";
import { createQuoteMessengerReference } from "@/lib/quote-messenger-reference";
import { validateQuoteFulfillment } from "@/lib/quote-checkout-intent";
import { provinceCustomer, provinceError } from "@/lib/web-order";

type QuoteRequestItem = {
  code: string;
  quantity: number;
};

type QuoteCustomerPayload = {
  name?: string;
  phone?: string;
  email?: string | null;
  documentType?: string | null;
  documentNumber?: string | null;
  address?: string | null;
};

export const maxDuration = 120;

export async function POST(request: Request) {
  let localQuoteId: string | null = null;
  let requestId: string | undefined;
  try {
    const session = await getSession();
    const shopper = session
      ? await prisma.user.findUnique({
          where: { id: session.userId },
          select: { phone: true },
        })
      : null;
    const payload = (await request.json()) as {
      requestId?: string;
      address?: string;
      items?: unknown;
      note?: string;
      deliveryType?: string;
      shalom?: unknown;
      customer?: QuoteCustomerPayload;
    };

    if (payload.requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.requestId)) {
      return NextResponse.json({ message: "Referencia de solicitud inválida." }, { status: 400 });
    }
    requestId = payload.requestId;
    if (payload.requestId) {
      const existing = await prisma.quote.findUnique({ where: { id: payload.requestId } });
      if (existing) return await existingQuoteResponse(existing);
    }
    const deliveryType = payload.deliveryType?.trim() || "DELIVERY";
    const province = deliveryType === "PROVINCE" ? provinceCustomer(payload.shalom) : undefined;
    if (deliveryType === "PROVINCE" ? !province : payload.shalom != null) {
      return NextResponse.json({message:provinceError}, {status:400});
    }
    if (province) payload.customer = {...province, email:payload.customer?.email};
    const customerAddress = payload.customer?.address?.trim() || payload.address?.trim() || null;
    let requestedItems: QuoteRequestItem[];

    try {
      requestedItems = normalizeQuoteLineInputs(payload.items);
    } catch (error) {
      if (error instanceof QuoteLineValidationError) {
        return NextResponse.json({ message: error.message }, { status: 400 });
      }

      throw error;
    }

    if (!requestedItems.length) {
      return NextResponse.json({ message: "No hay items para cotizar." }, { status: 400 });
    }

    const fulfillmentError = validateQuoteFulfillment(deliveryType, customerAddress);
    if (fulfillmentError) return NextResponse.json({ message: fulfillmentError }, { status: 400 });

    const customerName = payload.customer?.name?.trim() || session?.name?.trim() || "";
    const customerPhone = payload.customer?.phone?.trim() || shopper?.phone?.trim() || "";
    const customerEmail = payload.customer?.email?.trim() || session?.email?.trim() || null;
    const documentType = payload.customer?.documentType?.trim() || null;
    const documentNumber = payload.customer?.documentNumber?.trim() || null;

    if (customerName.length < 3) {
      return NextResponse.json(
        { message: "Ingresa el nombre o razón social del cliente para registrar la cotización." },
        { status: 400 },
      );
    }

    if (customerPhone.length < 6) {
      return NextResponse.json(
        { message: "Ingresa un teléfono de contacto válido para registrar la cotización." },
        { status: 400 },
      );
    }

    if (Boolean(documentType) !== Boolean(documentNumber)) {
      return NextResponse.json(
        { message: "Si ingresas documento, completa también el tipo y el número." },
        { status: 400 },
      );
    }

    const catalogProducts = await prisma.product.findMany({
      where: {
        AND: [buildSellableProductWhere()],
        code: {
          in: requestedItems.map((item) => item.code),
        },
      },
      select: {
        boxPrice: true,
        code: true,
        externalCode: true,
        externalId: true,
        id: true,
        isVisible: true,
        name: true,
        stockUnits: true,
        unitLabel: true,
        unitPrice: true,
        unitsPerBox: true,
        wholesaleMinQty: true,
        wholesalePrice: true,
      },
    });

    // Real-time stock check against the ERP to prevent overselling
    try {
      const client = new FacturadorClient({ ...getFacturadorConfig(), maxRetries: 0, timeoutMs: 10000 });
      await Promise.all(
        catalogProducts.map(async (product) => {
          const erpProduct = await client.getProductRealTime(product.code, product.externalId);
          if (erpProduct) {
            const rawStock = erpProduct.stock ?? erpProduct.stock_units ?? erpProduct.quantity ?? 0;
            const erpStock = Math.max(0, Math.floor(Number(rawStock)));
            
            // If database stock is out of sync, update in background and override local check
            if (product.stockUnits !== erpStock) {
              prisma.product.update({
                where: { id: product.id },
                data: { stockUnits: erpStock, isVisible: erpStock > 0 }
              }).catch(() => null);
              
              product.stockUnits = erpStock;
            }
          }
        })
      );
    } catch (erpError) {
      console.warn("[ERP quote validation] Error al consultar stock en tiempo real del ERP, usando base de datos local:", erpError);
    }

    const items = prepareQuoteLines({
      requestedItems,
      products: catalogProducts.map((product) => ({
        ...product,
        boxPrice: product.boxPrice === null ? null : Number(product.boxPrice),
        unitPrice: Number(product.unitPrice),
        wholesalePrice:
          product.wholesalePrice === null ? null : Number(product.wholesalePrice),
      })),
    });
    const settings = await getStoreSettings();
    const note = payload.note ?? "Cotización generada desde la tienda virtual.";
    const total = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const localQuote = await prisma.quote.create({
      data: {
        id: payload.requestId,
        currencySymbol: settings.currencySymbol,
        customerAddress,
        deliveryType,
        customerDocumentNumber: documentNumber,
        customerDocumentType: documentType,
        customerEmail,
        customerName,
        customerPhone,
        note,
        status: "PENDING",
        total,
        userId: session?.userId ?? null,
        items: {
          create: items.map((item) => ({
            code: item.code,
            externalId: item.externalId,
            name: item.name,
            productId: item.productId,
            quantity: item.quantity,
            tierLabel: item.tierLabel,
            total: item.total,
            unitPrice: item.unitPrice,
          })),
        },
      },
    });
    localQuoteId = localQuote.id;
    // Persist a signed, opaque link before ERP work begins. If it times out
    // after receiving the request, a retry uses this same quote and chat link
    // rather than risking a second quotation.
    const pendingMessengerHref = buildMessengerReferral(
      settings.messengerUrl,
      createQuoteMessengerReference(localQuote.id),
    ).href;
    await prisma.quote.update({ where: { id: localQuote.id }, data: { contactHref: pendingMessengerHref } });
    const client = new FacturadorClient({ ...getFacturadorConfig(), maxRetries: 0, timeoutMs: 10000 });
    const result = await client.createQuotation({
      customer: {
        address: customerAddress,
        documentNumber,
        documentType,
        email: customerEmail,
        name: customerName,
        phone: customerPhone,
      },
      items,
      note,
    });

    const { quoteNumber, externalId: quoteExternalId } = confirmQuotationResponse(result.response);
    const messengerReferral = buildMessengerReferral(
      settings.messengerUrl,
      createQuoteMessengerReference(localQuote.id),
    );
    const messengerHref = messengerReferral.href;
    const warnings = result.warnings.filter(Boolean);
    const messageBase = quoteNumber
      ? `Cotización ${quoteNumber} registrada en el ERP.`
      : "Cotización registrada en el ERP.";
    const customerModeLabel =
      result.customerMode === "created"
        ? "Cliente creado en ERP."
        : result.customerMode === "existing"
          ? "Cliente vinculado al registro existente."
          : "Se usó el cliente genérico del ERP.";
    const statusSteps = [
      {
        status: "success" as const,
        text: messageBase,
      },
      {
        status: result.customerMode === "default" ? ("warning" as const) : ("success" as const),
        text: customerModeLabel,
      },
      ...warnings.map(
        (warning) =>
          ({
            status: "warning" as const,
            text: warning,
          }),
      ),
    ];

    await prisma.quote.update({
      where: { id: localQuote.id },
      data: {
        erpCustomerId: result.customerId,
        erpCustomerMode: result.customerMode,
        erpExternalId: quoteExternalId,
        quoteNumber,
        status: "ERP_REGISTERED",
        statusSteps: toJson(statusSteps),
        contactHref: messengerHref,

      },
    });
    // PDF retrieval must never change an already-confirmed ERP registration.
    if (quoteExternalId && quoteNumber) after(async () => {
      try {
        const pdfUrl = await downloadAndSaveQuotePdf(quoteExternalId, quoteNumber);
        if (pdfUrl) await prisma.quote.update({ where: { id: localQuote.id }, data: { pdfUrl } });
      } catch { console.warn("[erp-quote] PDF retrieval failed after confirmed registration"); }
    });
    return NextResponse.json({
      localQuoteId: localQuote.id, message: messageBase, quoteNumber,
      whatsappHref: buildPublicWhatsappHref("Quiero consultar mi cotización " + (quoteNumber || "")),
      statusSteps, messengerHref, warnings, messengerConfigurationFallback: messengerReferral.usedFallback,
    });
  } catch (error) {
    if (requestId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.quote.findUnique({ where: { id: requestId } });
      if (existing) return await existingQuoteResponse(existing);
    }
    if (localQuoteId) {
      await prisma.quote
        .update({
          where: { id: localQuoteId },
          data: {
            errorMessage:
              error instanceof Error
                ? error.message
                : "No se pudo registrar la cotización en el ERP.",
            // The customer request already exists locally. It is an adviser
            // follow-up, not a failed checkout that should be duplicated.
            status: "IN_REVIEW",
            statusSteps: toJson([{
              status: "warning",
              text: "Solicitud recibida; un asesor confirmará la cotización antes de continuar.",
            }]),
          },
        })
        .catch(() => null);
      const storedQuote = await prisma.quote.findUnique({ where: { id: localQuoteId } });
      if (storedQuote) return await existingQuoteResponse(storedQuote);
    }

    return NextResponse.json(
      {
        message:
          error instanceof Error
            ? error.message
            : "No se pudo registrar la cotización en el ERP.",
      },
      { status: 500 },
    );
  }
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

import { buildSellableProductWhere } from "@/lib/store-shared";

async function existingQuoteResponse(quote: QuoteHandoffRecord) {
  const settings = await getStoreSettings();
  const reference = createQuoteMessengerReference(quote.id);
  // Rebuild the handoff instead of trusting a legacy stored URL: both old
  // unsigned refs and malformed historical values become the current signed,
  // official Messenger link on the next safe retry.
  const referral = buildMessengerReferral(quote.contactHref ?? settings.messengerUrl, reference);
  if (quote.contactHref !== referral.href) {
    await prisma.quote.update({ where: { id: quote.id }, data: { contactHref: referral.href } }).catch(() => null);
  }
  return NextResponse.json({
    ...buildQuoteMessengerHandoff(quote, referral.href),
    whatsappHref: buildPublicWhatsappHref("Quiero consultar mi cotización " + (quote.quoteNumber || "")),
    messengerConfigurationFallback: referral.usedFallback,
  });
}
