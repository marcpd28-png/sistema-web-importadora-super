import { WebContactRequired } from "@/lib/web-inbox";
import { z } from "zod";
import { chatOrderCode } from "@/lib/chat-order-code";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
import { saveWebAttachment, webPhoto, WebPaymentProofError } from "@/lib/web-voice";
import { prisma } from "@/lib/prisma";
import { cleanImage, readBounded } from "@/lib/astra-media-files";

export const runtime = "nodejs";
const uuid = z.string().uuid();
const limit = createSuperBotRateLimiter({ perClientLimit: 6, globalLimit: 40 });
let inProgress = 0;
const photoHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin" };
const paymentSchema = z.object({
  number: z.string().regex(chatOrderCode),
  method: z.enum(["Yape", "Plin", "Transferencia", "Deposito", "Depósito"]),
});

export async function GET(request: Request) {
  const session = uuid.safeParse(request.headers.get("x-web-session"));
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!session.success || !/^photo-[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404, headers: photoHeaders });
  const row = await prisma.shopAssistantLog.findFirst({ where: { id, sessionId: session.data, intent: "web-photo" }, select: { id: true } });
  const image = row ? await webPhoto(id).catch(() => null) : null;
  return image ? new Response(new Uint8Array(image), { headers: { ...photoHeaders, "Content-Type": "image/jpeg" } }) :
    new Response(null, { status: 404, headers: photoHeaders });
}

export async function POST(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  const session = uuid.safeParse(request.headers.get("x-web-session"));
  const key = uuid.safeParse(request.headers.get("x-web-request-id"));
  const error = (reason: string, status: number) => Response.json({ error: reason }, { status });
  if (!origin || origin.host !== request.headers.get("host") || !session.success || !key.success)
    return error("Origen o sesión inválidos.", 403);
  if (!request.body || !/^image\/(jpeg|png|webp)$/i.test(request.headers.get("content-type") ?? ""))
    return error("Selecciona una foto JPG, PNG o WebP.", 415);
  const number = request.headers.get("x-order-number");
  const method = request.headers.get("x-payment-method");
  const payment = number !== null || method !== null ? paymentSchema.safeParse({ number, method }) : undefined;
  if (payment && !payment.success) return error("Revisa el pedido y el medio de pago.", 400);
  if (!limit.check(superBotRateLimitClientKey(request)).allowed || inProgress >= 3)
    return error("Espera un momento antes de subir otra foto.", 429);
  inProgress++;
  try {
    const bytes = await readBounded(new Response(request.body), 6 * 1024 * 1024).catch(() => null);
    if (!bytes) return error("El tamaño máximo es de 6 MB.", 413);
    const jpg = await cleanImage(bytes).catch(() => null);
    if (!jpg) return error("No se pudo leer la foto.", 400);
    const saved = await saveWebAttachment(session.data, key.data, Buffer.from(jpg.split(",")[1], "base64"), true, payment?.data);
    return Response.json(saved, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof WebContactRequired) return error(cause.message, cause.statusCode);
    if (cause instanceof WebPaymentProofError) return error(cause.message, 409);
    return error("No se pudo guardar la imagen. Inténtalo nuevamente.", 503);
  } finally {
    inProgress--;
  }
}
