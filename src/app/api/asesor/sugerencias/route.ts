import { createHash } from "node:crypto";
import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canonical } from "@/lib/bot-studio/logic";
import { categories, hasContactDetails } from "@/lib/bot-studio/suggestions";
import { socialConversation, SocialInboxError } from "@/lib/social-inbox";

const schema = z.object({
  channel: z.enum(["telegram", "messenger", "tiktok"]),
  conversationId: z.string().regex(/^[\w-]{1,191}$/),
  category: z.enum(Object.keys(categories) as (keyof typeof categories)[]),
  question: z.string().trim().min(3).max(160).refine(value => !!canonical(value)),
  reply: z.string().trim().min(3).max(900),
}).strict();

const failure = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const session = await getMessageCenterSession();
  if (session?.role !== "ASESOR") return failure("No autorizado.", 403);
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!origin || !["http:", "https:"].includes(origin.protocol) ||
      origin.host !== request.headers.get("host")?.toLowerCase()) return failure("Origen no autorizado.", 403);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("Revisa la pregunta y la respuesta sugerida.", 400);
  const { channel, conversationId, question, reply, category } = parsed.data;
  if (hasContactDetails(question) || hasContactDetails(reply)) {
    return failure("Quita teléfonos, correos, enlaces y números personales.", 400);
  }
  const advisorId = session.userId;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([advisorId, channel, conversationId, category, question, reply])).digest("hex");
  try {
    if (channel !== "telegram" && !/^\d{1,30}$/.test(conversationId)) return failure("Chat no válido.", 400);
    // TikTok is shared. Check the actual channel before recording a proposal.
    if (channel === "tiktok") {
      const result = await socialConversation(conversationId, channel, AbortSignal.timeout(8000));
      if (result.conversation.id !== conversationId) return failure("Chat no disponible.", 404);
    }
    const result = await prisma.$transaction(async tx => {
      if (channel === "messenger") {
        const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "SocialAdvisorQueue" WHERE "channel"='messenger'
          AND "conversationId"=${conversationId} AND "advisorId"=${advisorId} FOR SHARE`;
        if (!rows.length) return null;
      } else if (channel === "telegram") {
        const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Conversation" c
          JOIN "ChatContact" p ON p.id = c."contactId"
          WHERE c.id = ${conversationId} AND c.channel = 'TELEGRAM' AND c."assignedUserId" = ${advisorId}
            AND COALESCE(p."externalId", '') NOT LIKE 'SIMULATOR:%' FOR SHARE OF c`;
        if (!rows.length) return null;
      }
      return tx.botSuggestion.createMany({
        data: [{ advisorId, fingerprint, channel, category, question, reply }],
        skipDuplicates: true,
      });
    });
    if (!result) return failure("Esta conversación ya no está en tu bandeja.", 404);
    return Response.json({ ok: true, duplicate: result.count === 0 });
  } catch (error) {
    return error instanceof SocialInboxError
      ? failure("No se pudo comprobar el canal.", error.status)
      : failure("No se pudo guardar la propuesta. Vuelve a intentarlo.", 500);
  }
}
