import { getMessageCenterSession } from "@/lib/auth";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { whatsappDraft } from "@/lib/whatsapp-draft";
import { z } from "zod";

const limiter = createSuperBotRateLimiter({ perClientLimit: 12, globalLimit: 60 });
const input = z.object({ messageId: z.string().trim().min(1).max(191) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getMessageCenterSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase()
    || !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "No autorizado." }, { status: 403 });
  }
  const limit = limiter.check(session.userId);
  if (!limit.allowed) return Response.json({ error: "Espera un momento antes de volver a intentarlo." },
    { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
  const body = input.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Mensaje inválido." }, { status: 400 });
  try {
    const { id } = await params;
    const { status, ...result } = await whatsappDraft({
      conversationId: id, messageId: body.data.messageId,
      advisorId: session.role === "ASESOR" ? session.userId : undefined,
    });
    return Response.json(result, { status, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "No se pudo preparar el borrador. Intenta de nuevo." }, { status: 503 });
  }
}
