import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { MessageTransportError } from "@/lib/message-transport-error";
import { activeWebContact, webIdentity, WebContactRequired } from "@/lib/web-inbox";
import { prisma } from "@/lib/prisma";
import { isShippingPaymentMenu, shippingPaymentMenu } from "@/lib/web-assistant-shortcuts";
import { gallerySelectionLabel, validGalleryCodes } from "@/lib/web-catalog";

const schema = z.object({
  message: z.string().trim().min(1).max(1200),
  replyToMessageId: z.string().trim().min(1).max(180).optional(),
  context: z.object({ sessionId: z.string().uuid() }),
  productContextCode: z.string().max(64).nullish(),
  productQuestionCode: z.string().trim().min(1).max(64).optional(),
  galleryCodes: z.custom<string[]>(validGalleryCodes).optional(),
  contextCategorySlug: z.string().max(120).nullish(),
  presentation: z.enum(["web-carousel"]).optional(),
  recentMessages: z.array(z.object({ role: z.enum(["assistant", "user"]), text: z.string().max(4000) })).max(24).optional(),
}).refine(input=>!input.productQuestionCode || (!input.galleryCodes && input.message.length<=160))
  .refine(input => !input.replyToMessageId || !(input.productQuestionCode || input.galleryCodes || input.productContextCode || input.contextCategorySlug));
export async function POST(request: Request) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Consulta no válida." }, { status: 400 });
  const session = input.data.context.sessionId;
  const { galleryCodes } = input.data;
  const chatCode = webIdentity(session, "").code;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (!input.data.replyToMessageId && !galleryCodes && input.data.presentation === "web-carousel" && isShippingPaymentMenu(input.data.message)) {
      if (!await activeWebContact(prisma, session)) throw new WebContactRequired();
      const { text, intent } = shippingPaymentMenu;
      const meta = { intent };
      // A self-service menu turn belongs in the visitor's history. Queuing it as
      // a new sales question would interrupt a pending reply or order proposal.
      const saved = await prisma.shopAssistantLog.create({
        data: { sessionId: session, userMessage: input.data.message, finalReply: text, intent, replyPayload: { meta } },
        select: { createdAt: true },
      });
      return Response.json({ text, meta, chatCode, createdAt: saved.createdAt }, { headers });
    }
    const saved = await createShopAssistantLog({
      sessionId: session, userMessage: galleryCodes ? gallerySelectionLabel(galleryCodes.length) : input.data.message,
      productContextCode: input.data.productContextCode, contextCategorySlug: input.data.contextCategorySlug,
      productQuestionCode: input.data.productQuestionCode,
      replyToMessageId: input.data.replyToMessageId,
      galleryCodes,
    });
    // Acknowledge the incoming turn. The chat receives Astra's verified reply
    // through its message feed, with the same ID on delivery and on reload.
    return Response.json({ text: "", chatCode, createdAt: saved.createdAt }, { headers });
  } catch (error) {
    if (error instanceof MessageTransportError) return Response.json({ error: error.message }, { status: error.statusCode, headers });
    console.error("[WEB_ASSISTANT_ERROR]", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "No se pudo guardar el mensaje. Vuelve a intentarlo." },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
