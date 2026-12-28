import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { webIdentity } from "@/lib/web-inbox";
import { answerShopAssistant } from "@/lib/shop-assistant";
import { astraGreeting } from "@/lib/astra-sales-context";

const schema = z.object({
  message: z.string().trim().min(1).max(1200),
  context: z.object({ sessionId: z.string().uuid() }),
  productContextCode: z.string().max(64).nullish(),
  contextCategorySlug: z.string().max(120).nullish(),
  presentation: z.enum(["web-carousel"]).optional(),
  recentMessages: z.array(z.object({ role: z.enum(["assistant", "user"]), text: z.string().max(4000) })).max(24).optional(),
});
export async function POST(request: Request) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Consulta no válida." }, { status: 400 });
  const session = input.data.context.sessionId;
  const chatCode = webIdentity(session, "").code;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const reply = await answerShopAssistant({
      message: input.data.message,
      browsingCatalog: true,
      productContextCode: input.data.productContextCode,
      contextCategorySlug: input.data.contextCategorySlug,
      recentMessages: input.data.recentMessages,
      maxProductCards: input.data.presentation === "web-carousel" ? 8 : undefined,
    });
    const normalizedMessage = input.data.message.trim().toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const isStandaloneGreeting = /^(?:hola+|buenas?|buenos dias|buenas tardes|buenas noches)[!,. ]*$/.test(normalizedMessage);
    const effectiveReply = isStandaloneGreeting && !reply.text.trim()
      ? { ...reply, text: astraGreeting }
      : reply;
    const saved = await createShopAssistantLog({
      sessionId: session, userMessage: input.data.message,
      productContextCode: input.data.productContextCode, contextCategorySlug: input.data.contextCategorySlug,
    });
    return Response.json({ ...effectiveReply, chatCode, createdAt: saved.createdAt }, { headers });
  } catch (error) {
    console.error("[WEB_ASSISTANT_ERROR]", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "No se pudo guardar el mensaje. Vuelve a intentarlo." },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
