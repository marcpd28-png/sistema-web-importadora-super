import { z } from "zod";
import { getMessagingOwnerSession } from "@/lib/auth";
import { decideCorrection, listCorrections, previewCorrection, scanConversation } from "@/lib/bot-corrections/service";
import { SocialInboxError } from "@/lib/social-inbox";

const id = z.string().regex(/^[\w-]{43}$/);
const chat = z.object({ channel: z.enum(["messenger", "tiktok"]), conversationId: z.string().regex(/^\d{1,80}$/) });
const listing = chat.partial().extend({
  status: z.enum(["PENDING", "ACCEPTED", "REJECTED", "REVOKED"]).default("PENDING"),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).strict().refine(input => Boolean(input.channel) === Boolean(input.conversationId));
const command = z.discriminatedUnion("action", [
  chat.extend({ action: z.literal("scan") }).strict(),
  z.object({ action: z.literal("accept"), id, revision: id }).strict(),
  z.object({ action: z.enum(["reject", "revoke"]), id }).strict(),
]);

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
function failure(error: unknown) {
  if (error instanceof SocialInboxError) return json({ error: error.message }, error.status);
  if (error instanceof z.ZodError) return json({ error: "Solicitud no válida." }, 400);
  return json({ error: "No se pudo completar la revisión. Vuelve a intentarlo." }, 500);
}

export async function GET(request: Request) {
  if (!await getMessagingOwnerSession()) return json({ error: "No autorizado." }, 403);
  try {
    const query = new URL(request.url).searchParams;
    if (query.has("id")) return json(await previewCorrection(id.parse(query.get("id"))));
    const { status, offset, channel, conversationId } = listing.parse(Object.fromEntries(query));
    return json(await listCorrections(status, offset, channel, conversationId));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const owner = await getMessagingOwnerSession();
  if (!owner) return json({ error: "No autorizado." }, 403);
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!origin || !["http:", "https:"].includes(origin.protocol) || origin.host !== request.headers.get("host")?.toLowerCase()) {
    return json({ error: "Origen no autorizado." }, 403);
  }
  try {
    const input = command.parse(await request.json().catch(() => null));
    if (input.action === "scan") return json(await scanConversation(input.channel, input.conversationId));
    await decideCorrection(input.id, input.action, owner.userId, input.action === "accept" ? input.revision : undefined);
    return json({ ok: true });
  } catch (error) { return failure(error); }
}
