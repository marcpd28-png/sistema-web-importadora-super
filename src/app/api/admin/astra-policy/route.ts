import { z } from "zod";
import { getMessagingOwnerSession } from "@/lib/auth";
import { channels, policySchema } from "@/lib/astra-policy";
import { savePolicy } from "@/lib/astra-policy-store";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { photoDelivery } from "@/lib/astra-photo-delivery";
import { applyPhotoFilter } from "@/lib/astra-sent-photos";
import { photoIntent } from "@/lib/astra-photo-request";
import { cleanText, draftServices, type Turn } from "@/lib/whatsapp-draft";
import { prepareDraft } from "@/lib/astra-decision";
import { contentsInquiry } from "@/lib/astra-contents";
import { resolveSales } from "@/lib/astra-sales-resolution";

const common = { channel: z.enum(channels), config: policySchema };
const schema = z.discriminatedUnion("action", [
  z.object({ ...common, action: z.literal("save"), revision: z.number().int().min(0).max(2147483646) }).strict(),
  z.object({ ...common, action: z.literal("test"), message: z.string().trim().min(1).max(600),
    history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(600) }).strict()).max(12),
  }).strict(),
]);
const limiter = createSuperBotRateLimiter({ perClientLimit: 20, globalLimit: 80 });
const json = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  const session = await getMessagingOwnerSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase() ||
    !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "No autorizado." }, 403);
  }
  if (!limiter.check(session.userId).allowed) return json({ error: "Espera un momento antes de repetir la operación." }, 429);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Revisa los campos del formulario. " + parsed.error.issues[0].message }, 400);
  const data = parsed.data;
  const { channel, config } = data;
  try {
    if (data.action === "save") {
      const saved = await savePolicy(channel, config, data.revision, session.userId);
      return saved ? json({ saved }) : json({ error: "Se guardó otra versión. Recarga la página para revisar los cambios." }, 409);
    }
    if (!config.enabled || !await draftServices.enabled()) return json({ error: "Las sugerencias están en pausa." }, 503);
    const message = cleanText(data.message);
    const recentMessages = data.history.slice(Math.max(0, data.history.length - config.history))
      .map(item => ({ role: item.role, text: cleanText(item.text) }));
    const turns = [...recentMessages, { role: "user", text: message }].reverse().map((item, i): Turn => ({
      id: String(i), content: item.text, createdAt: new Date(Date.now() - i * 1000), status: "sent",
      messageType: "TEXT", senderType: item.role === "user" ? "CUSTOMER" : "AGENT",
      direction: item.role === "user" ? "INBOUND" : "OUTBOUND", astraReply: item.role === "assistant",
    }));
    const verified = contentsInquiry(message) || (turns[1]?.astraReply && /^Incluye /i.test(turns[1].content))
      ? await resolveSales(channel, "simulator", turns, config) : undefined;
    const result = verified ?? await prepareDraft({ channel, message, recentMessages }, draftServices, config);
    if (result.status !== 200) return json(result, result.status);
    const evidence = applyPhotoFilter({ ...result.evidence, photoIntent: result.evidence.photoIntent ?? photoIntent(message) });
    return json({ status: 200, ...photoDelivery(result.text, evidence) }, 200);
  } catch {
    return json({ error: "No se completó la operación. Vuelve a intentarlo." }, 503);
  }
}
