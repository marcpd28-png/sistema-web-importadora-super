import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { legacyWebContactText, webContactSchema, webContactLogId, webIdentity } from "@/lib/web-inbox";
import { readMessengerLink } from "@/lib/web-messenger-entry";
import { prisma } from "@/lib/prisma";

const requestSchema = z.object({
  sessionId: z.string().uuid(), contact: webContactSchema, messengerToken: z.string().uuid().optional(),
}).strict();

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const origin = request.headers.get("origin");
  if (!origin || URL.canParse(origin) === false || new URL(origin).host !== request.headers.get("host") ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Origen no autorizado." }, { status: 403, headers });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({
    error: "Revisa tu nombre o apodo. Si das un celular, usa 9 dígitos en Perú o incluye el prefijo con + para otro país.",
  }, { status: 400, headers });
  const { sessionId, contact, messengerToken } = parsed.data;
  const { code, conversationId } = webIdentity(sessionId, "");
  try {
    const fromMessenger = Boolean(messengerToken && await readMessengerLink(messengerToken)) ||
      Boolean(await prisma.shopAssistantLog.findFirst({
        where: { sessionId, OR: [{ id: { startsWith: "messenger-" } }, { id: webContactLogId(conversationId) }] },
        select: { id: true },
      }));
    const userMessage = fromMessenger ? "" : legacyWebContactText;
    const saved = await createShopAssistantLog({ sessionId, userMessage }, contact);
    return Response.json({ chatCode: code, userMessage, text: "", createdAt: saved.createdAt }, { headers });
  } catch {
    return Response.json({ error: "No pudimos guardar tus datos. Inténtalo de nuevo." }, { status: 503, headers });
  }
}
