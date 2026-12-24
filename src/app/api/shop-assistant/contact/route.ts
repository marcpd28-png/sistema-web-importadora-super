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
    error: "Revisa tu nombre o apodo. Si das un celular, usa 9 dígitos en Perú o incluye el prefijo con + para otro país.",
  }, { status: 400, headers });
  const { sessionId, contact } = parsed.data;
  const { code } = webIdentity(sessionId, "");
  // Contact fields belong only in the private contact record. This event is
  // safe to replay in the browser and is excluded from model context.
  const userMessage = "Compartí mis datos de contacto.";
  try {
    const saved = await createShopAssistantLog({ sessionId, userMessage }, contact);
    return Response.json({ chatCode: code, userMessage, text: "", createdAt: saved.createdAt }, { headers });
  } catch {
    return Response.json({ error: "No pudimos guardar tus datos. Inténtalo de nuevo." }, { status: 503, headers });
  }
}
