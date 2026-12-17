import { z } from "zod";
import { answerWebAssistant, readWebTurns } from "@/lib/web-assistant";
import { rememberReply } from "@/lib/web-assistant-context";
import { getConfiguredMessengerUrl } from "@/lib/messenger-url";
import { finalizeStoreReply } from "@/lib/store-reply-policy";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { webIdentity } from "@/lib/web-inbox";
import { webChatState, webMode } from "@/lib/web-chat";

const schema = z.object({
  message: z.string().trim().min(1).max(1200),
  context: z.object({ sessionId: z.string().uuid().optional() }).optional(),
  productContextCode: z.string().max(64).nullish(),
  contextCategorySlug: z.string().max(120).nullish(),
  presentation: z.enum(["web-carousel"]).optional(),
  recentMessages: z.array(z.object({ role: z.enum(["assistant", "user"]), text: z.string().max(4000) })).max(24).optional(),
});
export async function POST(request: Request) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Consulta no válida." }, { status: 400 });
  const session = input.data.context?.sessionId;
  const chatCode = session ? webIdentity(session, "").code : undefined;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (session && webMode(await webChatState(session)) !== "bot") {
      const saved = await createShopAssistantLog({ sessionId: session, userMessage: input.data.message, intent: "web-human" });
      return Response.json({ text: "", chatCode, createdAt: saved.createdAt }, { headers });
    }
    const messengerUrl = await getConfiguredMessengerUrl().catch(() => undefined);
    const rows = await readWebTurns(input.data.context?.sessionId);
    const { reply, memory } = await answerWebAssistant({
      ...input.data,
      messengerUrl,
      maxProductCards: input.data.presentation === "web-carousel" ? 12 : undefined,
    }, rows);
    const finalReply = session && (reply.meta?.intent === "web-advisor" || reply.meta?.intent === "human-assistance")
      ? { ...reply, text: "Solicité un asesor para este chat. Puedes dejar tu consulta aquí y recibirás la respuesta en esta conversación.", quickActions: [] }
      : finalizeStoreReply(reply, messengerUrl);
    const webState = rememberReply(memory, finalReply);
    const saved = await createShopAssistantLog({
      sessionId: input.data.context?.sessionId,
      userMessage: input.data.message,
      baseReply: reply.text,
      finalReply: finalReply.text,
      intent: finalReply.meta?.intent,
      handoff: Boolean(finalReply.meta?.handoffAfterReply || finalReply.meta?.requiresAdvisor),
      usedOllama: finalReply.meta?.usedOllama,
      ollamaModel: finalReply.meta?.ollamaModel,
      ollamaLatencyMs: finalReply.meta?.ollamaLatencyMs,
      productsCount: finalReply.products?.length ?? 0,
      productIds: finalReply.products?.map((product) => product.id),
      replyPayload: { ...finalReply, webState },
    });
    return Response.json({ ...(saved.answered ? finalReply : { text: "" }), chatCode, createdAt: saved.createdAt }, { headers });
  } catch (error) {
    console.error("[WEB_ASSISTANT_ERROR]", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "No se pudo consultar el catálogo. Vuelve a intentarlo." },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
