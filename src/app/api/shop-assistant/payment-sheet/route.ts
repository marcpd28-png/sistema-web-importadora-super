import { z } from "zod";
import { chatOrderCode } from "@/lib/chat-order-code";
import { issuedPaymentVersion } from "@/lib/web-order-service";
import { readPaymentCard, sheetVersion } from "@/lib/astra-payment-sheet";
import { prisma } from "@/lib/prisma";
import { shippingPaymentMenu } from "@/lib/web-assistant-shortcuts";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin", "X-Robots-Tag": "noindex, noarchive" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host"))
    return new Response(null, { status: 403, headers });
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  if (!session.success) return new Response(null, { status: 404, headers });
  const number = request.headers.get("x-order-number");
  let version = sheetVersion;
  if (number === null && request.headers.get("x-web-menu") === shippingPaymentMenu.intent) {
    const requested = await prisma.shopAssistantLog.findFirst({
      where: { sessionId: session.data, intent: shippingPaymentMenu.intent }, select: { id: true },
    });
    if (!requested) return new Response(null, { status: 404, headers });
  } else {
    const issued = number && chatOrderCode.test(number) && await issuedPaymentVersion(session.data, number);
    if (!issued) return new Response(null, { status: 404, headers });
    version = issued;
  }
  const image = (await readPaymentCard(prisma, version, true))?.jpeg;
  if (!image) return new Response(null, { status: 503, headers });
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/jpeg" } });
}
