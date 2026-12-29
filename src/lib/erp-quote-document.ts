import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getFacturadorConfig } from "./facturador/client";
import { prisma } from "./prisma";
import { quoteDocumentPath, quoteFilename } from "./quote-document";

export const quoteFields = {
  id: true,
  quoteNumber: true,
  erpExternalId: true,
  status: true,
  updatedAt: true,
} as const;
export type QuoteRef = Prisma.QuoteGetPayload<{ select: typeof quoteFields }>;
type Db = Pick<Prisma.TransactionClient, "quote" | "astraSale">;
type Destination = { channel: "WEB" | "WHATSAPP" | "MESSENGER"; conversationId: string };

export function deskPrefix(chat: Destination) {
  const scope = createHash("sha256")
    .update(chat.channel + ":" + chat.conversationId)
    .digest("hex");
  return "desk-" + scope.slice(0, 32) + "-";
}

export function revisionQuoteId(chat: Destination, revision: string) {
  return deskPrefix(chat) + "revision-" + revision;
}

export function deskQuoteId(
  chat: Destination,
  items: { code: string; quantity: number; priceCents: number }[],
  now = Date.now(),
) {
  const lines = items
    .map((p) => [p.code, p.quantity, p.priceCents])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]), "en"));
  const date = new Date(now - 5 * 3600000).toISOString().slice(0, 10);
  return (
    deskPrefix(chat) +
    createHash("sha256")
      .update(JSON.stringify([date, lines]))
      .digest("hex")
      .slice(0, 40)
  );
}

export function registered(
  quote: QuoteRef | null,
): quote is QuoteRef & { erpExternalId: string; quoteNumber: string } {
  return !!quote?.quoteNumber && !!quote.erpExternalId && /^[\w-]{1,120}$/.test(quote.erpExternalId);
}

// Only server-assigned chat IDs and orders from this conversation are eligible.
// Never use a phone number, a display name or a PDF URL as proof of ownership.
export async function quoteForChat(db: Db, chat: Destination, id: string) {
  if (id.startsWith("web-order-") && chat.channel === "WEB") {
    const sale = await db.astraSale.findFirst({
      where: {
        ...chat,
        orderId: id.slice("web-order-".length),
        order: { isTest: false },
      },
      select: { orderId: true },
    });
    if (!sale) return null;
  } else if (!id.startsWith(deskPrefix(chat))) return null;
  const quote = await db.quote.findUnique({ where: { id }, select: quoteFields });
  return registered(quote) ? quote : null;
}

export function documentFields(quote: { id: string; quoteNumber: string }) {
  return {
    mediaUrl: quoteDocumentPath(quote.id),
    content: "Cotización ERP " + quote.quoteNumber,
    metadata: { quoteNumber: quote.quoteNumber, filename: quoteFilename(quote.quoteNumber) },
  };
}

export async function readQuotePDF(response: Response) {
  const max = 12 * 1024 * 1024;
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw Error("PDF no disponible");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw Error("PDF demasiado grande");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = Buffer.concat(chunks, size);
  if (bytes.toString("ascii", 0, 5) !== "%PDF-" || !bytes.subarray(-1024).includes("%%EOF"))
    throw Error("El ERP no devolvió un PDF completo");
  return bytes;
}

export async function fetchQuotePDF(externalId: string) {
  if (!/^[\w-]{1,120}$/.test(externalId)) throw Error("Referencia ERP inválida");
  const erp = getFacturadorConfig();
  const endpoint = new URL("/print/quotation/" + externalId + "/a4", erp.baseUrl);
  return readQuotePDF(
    await fetch(endpoint, {
      headers: { Authorization: "Bearer " + erp.token, Accept: "application/pdf" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    }),
  );
}

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function quoteResponse(id: string, download: boolean) {
  const quote = await prisma.quote.findUnique({ where: { id }, select: quoteFields });
  if (!registered(quote)) return new Response(null, { status: 404, headers: privateHeaders });
  try {
    const bytes = await fetchQuotePDF(quote.erpExternalId);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition":
          (download ? "attachment" : "inline") + '; filename="' + quoteFilename(quote.quoteNumber) + '"',
      },
    });
  } catch {
    return new Response("El PDF del ERP no está disponible. Vuelve a abrirlo sin generar otra cotización.", {
      status: 502,
      headers: privateHeaders,
    });
  }
}
