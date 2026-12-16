import { z } from "zod";
import { answerSuperBot } from "@/lib/super-bot";
import { getConfiguredMessengerUrl } from "@/lib/messenger-url";
import { finalizeStoreReply } from "@/lib/store-reply-policy";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";

const schema = z.object({
  message: z.string().trim().min(1).max(1200),
  context: z.object({ sessionId: z.string().uuid().optional() }).optional(),
  productContextCode: z.string().max(64).nullish(),
  contextCategorySlug: z.string().max(120).nullish(),
  presentation: z.enum(["web-carousel"]).optional(),
  recentMessages: z.array(z.object({ role: z.enum(["assistant", "user"]), text: z.string().max(4000) })).max(6).optional(),
});
export async function POST(request: Request) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Consulta no válida." }, { status: 400 });
  const messengerUrl = await getConfiguredMessengerUrl().catch(() => undefined);
  try {
    const reply = await answerSuperBot({
      ...input.data,
      maxProductCards: input.data.presentation === "web-carousel" ? 12 : undefined,
    });
    const finalReply = finalizeStoreReply(reply, messengerUrl);
    await createShopAssistantLog({
      sessionId: input.data.context?.sessionId,
      userMessage: input.data.message,
      baseReply: reply.text,
      finalReply: finalReply.text,
      intent: finalReply.meta?.intent,
      usedOllama: finalReply.meta?.usedOllama,
      ollamaModel: finalReply.meta?.ollamaModel,
      ollamaLatencyMs: finalReply.meta?.ollamaLatencyMs,
      productsCount: finalReply.products?.length ?? 0,
      productIds: finalReply.products?.map((product) => product.id),
      replyPayload: finalReply as unknown as Record<string, unknown>,
    });
    return Response.json(finalReply, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(finalizeStoreReply({ text: "" }, messengerUrl), { headers: { "Cache-Control": "no-store" } });
  }
}
