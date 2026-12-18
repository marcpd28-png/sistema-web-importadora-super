import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { prisma } from "@/lib/prisma";
import { draftServices } from "@/lib/whatsapp-draft";
import { latestCustomer, queueDrafts, reviewThread, type DraftTarget } from "@/lib/astra-review";

const input = z.object({
  channel: z.enum(["WHATSAPP", "WEB", "MESSENGER"]),
  conversationId: z.string().trim().min(1).max(191),
  messageId: z.string().trim().min(1).max(191),
  retry: z.boolean().optional(),
}).strict();

const limiter = createSuperBotRateLimiter({ perClientLimit: 120, globalLimit: 900 });

function respond(body: object, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function mayRead(target: DraftTarget, session: { userId: string; role: string }) {
  const { channel, conversationId } = target;
  if (channel === "MESSENGER") {
    if (!/^\d{1,30}$/.test(conversationId)) return false;
    try { await requireSocialQueueAccess(session, "messenger", conversationId); }
    catch { return false; }
    return true;
  }
  const owner = session.role === "ADMIN";
  return !!await prisma.conversation.findFirst({
    where: { id: conversationId, channel, ...(owner ? {} : { assignedUserId: session.userId }) },
    select: { id: true },
  });
}

export async function readDraft(request: Request, legacyWhatsAppId?: string) {
  const session = await getMessageCenterSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase() ||
    !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return respond({ error: "No autorizado." }, 403);
  }
  if (!limiter.check(session.userId).allowed) return respond({ error: "Espera un momento para continuar." }, 429);
  const body = await request.json().catch(() => null);
  const parsed = input.safeParse(legacyWhatsAppId ?
    { channel: "WHATSAPP", conversationId: legacyWhatsAppId, messageId: body?.messageId } : body);
  if (!parsed.success) return respond({ error: "Solicitud inválida." }, 400);
  const { retry, ...target } = parsed.data;
  const unavailable = () => respond({ error: "Conversación no disponible." }, 404);
  const pending = () => respond({ pending: true }, 202);
  try {
    if (!await mayRead(target, session)) return unavailable();
    if (!await draftServices.enabled()) return respond({ error: "Las sugerencias están en pausa." }, 503);
    const cached = await prisma.astraDraft.findUnique({ where: { channel_conversationId_messageId: target } });
    if (cached?.state === "pending" || cached?.state === "running") return pending();

    const latest = latestCustomer(await reviewThread(target), target.messageId);
    if (!latest || cached?.state === "stale") return respond({ stale: true }, 409);
    if (!await mayRead(target, session)) return unavailable();
    if (!cached) {
      await queueDrafts([{ ...target, receivedAt: latest.createdAt }]);
      return pending();
    }
    if (cached.state === "ready" && cached.text) return respond({ text: cached.text }, 200);
    if (cached.state === "review") return respond({ error: "Esta consulta necesita tu revisión personal." }, 422);
    if (cached.state === "failed" && retry && cached.attempts < 4) {
      await prisma.astraDraft.updateMany({
        where: { ...target, state: "failed", attempts: cached.attempts },
        data: { state: "pending", dueAt: new Date() },
      });
      return pending();
    }
    return respond({ error: "No se pudo preparar la sugerencia.", retryable: cached.attempts < 4 }, 503);
  } catch {
    return respond({ error: "No se pudo consultar el borrador.", retryable: true }, 503);
  }
}
