import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { webContactSchema, webIdentity } from "@/lib/web-inbox";

const requestSchema = z.object({
  sessionId: z.string().uuid(), contact: webContactSchema,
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
    error: "Revisa tu nombre y el celular. En Perú usa 9 dígitos. Para otro país incluye el prefijo con +.",
  }, { status: 400, headers });
  const { sessionId, contact } = parsed.data;
  const { code } = webIdentity(sessionId, "");
  // Contact fields belong only in the private contact record. This event is
  // safe to replay in the browser and is excluded from model context.
  const userMessage = "Compartí mis datos de contacto.";
  const text = "¡Gracias! El equipo puede encontrar esta conversación con el código " + code + ".";
  try {
    const saved = await createShopAssistantLog({
      sessionId, userMessage, finalReply: text, intent: "web-contact",
      replyPayload: { text, meta: { intent: "web-contact" } },
    }, contact);
    return Response.json({ chatCode: code, userMessage, text: saved.answered ? text : "", createdAt: saved.createdAt }, { headers });
  } catch {
    return Response.json({ error: "No pudimos guardar tus datos. Inténtalo de nuevo." }, { status: 503, headers });
  }
}
