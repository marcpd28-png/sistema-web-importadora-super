import { z } from "zod";
import { chatOrderCode } from "@/lib/chat-order-code";
import { canReadPaymentSheet } from "@/lib/web-order-service";
import { paymentJPEG } from "@/lib/astra-payment-sheet";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin", "X-Robots-Tag": "noindex, noarchive" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host"))
    return new Response(null, { status: 403, headers });
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  const number = request.headers.get("x-order-number") ?? "";
  if (!session.success || !chatOrderCode.test(number) ||
      !(await canReadPaymentSheet(session.data, number))) return new Response(null, { status: 404, headers });
  const image = await paymentJPEG();
  if (!image) return new Response(null, { status: 503, headers });
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/jpeg" } });
}
