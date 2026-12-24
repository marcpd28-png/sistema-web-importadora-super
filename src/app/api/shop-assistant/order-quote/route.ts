import { z } from "zod";
import { registerWebOrderQuote, webOrderQuotePDF } from "@/lib/web-order-erp-quote";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  const number = request.headers.get("x-order-number") || "";
  if (!origin || origin.host !== request.headers.get("host") || !session.success)
    return new Response(null, { status: 403, headers });
  if (!/^P-[0-9A-F]{10}$/.test(number)) return new Response(null, { status: 400, headers });
  try {
    if (new URL(request.url).searchParams.has("pdf")) {
      const bytes = await webOrderQuotePDF(session.data, number);
      return bytes ? new Response(new Uint8Array(bytes), { headers: {
        ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="Cotizacion-' + number + '.pdf"',
      } }) : new Response(null, { status: 404, headers });
    }
    const quote = await registerWebOrderQuote(session.data, number);
    if (!quote) return new Response(null, { status: 404, headers });
    const status = quote.status === "PENDING" && Date.now() - +quote.updatedAt > 120_000 ? "IN_REVIEW" : quote.status;
    return Response.json({ status, number: quote.quoteNumber }, { headers });
  } catch {
    return Response.json({ status: "IN_REVIEW" }, { status: 503, headers });
  }
}
