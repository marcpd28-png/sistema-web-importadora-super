import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getMessagingOwnerSession } from "@/lib/auth";
import { SocialInboxError } from "@/lib/social-inbox";
import { commentsBridge, loadFacebookComments, replyToFacebookComment, resolveFacebookThread, setFacebookCommentBot, validateCommentId } from "@/lib/facebook-comments";
import { controlView, manualTakeover, resumeThread, readControl, setAutomation } from "@/lib/astra-facebook-control";

export const dynamic = "force-dynamic";
function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof SocialInboxError ? error.message : "No se pudo completar la operación de comentarios." }, { status: error instanceof SocialInboxError ? error.status : 500 });
}
export async function GET(request: NextRequest) {
  if (!(await getMessagingOwnerSession())) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  if (process.env.FACEBOOK_COMMENTS_ENABLED === "false") return NextResponse.json({ error: "La bandeja real está desactivada en el servidor." }, { status: 503 });
  try {
    const params = request.nextUrl.searchParams;
    const action = params.get("action");
    if (action === "automation") return NextResponse.json(controlView(await readControl()), { headers: { "Cache-Control": "no-store" } });
    if (action === "status") return NextResponse.json(await commentsBridge("/status"), { headers: { "Cache-Control": "no-store" } });
    const id = params.get("conversationId");
    if (id) {
      validateCommentId(id);
      if (action === "preview") {
        const { previewFacebook } = await import("@/lib/astra-facebook-worker");
        return NextResponse.json(await previewFacebook(id), { headers: { "Cache-Control": "no-store" } });
      }
      const result = action === "post" ? await commentsBridge(`/threads/${id}/post`) : await loadFacebookComments(id, params.get("cursor") || undefined);
      return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    const query = new URLSearchParams({ page: params.get("page") || "1", status: params.get("status") || "all", search: (params.get("search") || "").slice(0, 100) });
    const postId = params.get("postId");
    if (postId) {
      if (!/^[0-9_]{1,100}$/.test(postId)) return NextResponse.json({error:"Publicación no válida."},{status:400});
      query.set("postId",postId);
    }
    return NextResponse.json(await commentsBridge(`/threads?${query}`), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
const id = z.string().regex(/^\d{1,25}$/);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("automation"), conversationId: id, enabled: z.boolean(), requestId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("pageAutomation"), enabled: z.boolean(), revision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("reply"), conversationId: id, messageId: id, text: z.string().trim().min(1).max(1000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("resolve"), conversationId: id, resolved: z.boolean(), requestId: z.string().uuid() }),
]);
export async function POST(request: NextRequest) {
  const session = await getMessagingOwnerSession();
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  if (process.env.FACEBOOK_COMMENTS_ENABLED === "false") return NextResponse.json({ error: "La bandeja real está desactivada en el servidor." }, { status: 503 });
  let sameOrigin = false;
  try { const origin = new URL(request.headers.get("origin") || ""); sameOrigin = ["https:", "http:"].includes(origin.protocol) && origin.host === request.headers.get("host")?.toLowerCase(); } catch { /* fail closed */ }
  if (!sameOrigin) return NextResponse.json({ error: "Origen no autorizado." }, { status: 403 });
  try {
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Revisa el comentario seleccionado y escribe hasta 1000 caracteres." }, { status: 400 });
    if (parsed.data.action === "automation") {
      const { conversationId, enabled, requestId } = parsed.data;
      if (!enabled) await manualTakeover(conversationId);
      const result = await setFacebookCommentBot(conversationId, enabled, requestId);
      if (enabled) await resumeThread(conversationId);
      return NextResponse.json(result);
    }
    if (parsed.data.action === "pageAutomation") {
      return NextResponse.json(await setAutomation(parsed.data.enabled, parsed.data.revision, session.userId));
    }
    if (parsed.data.action === "reply") {
      await manualTakeover(parsed.data.conversationId, parsed.data.messageId);
      return NextResponse.json({ message: await replyToFacebookComment(parsed.data) }, { status: 202 });
    }
    if (parsed.data.resolved) await manualTakeover(parsed.data.conversationId);
    const thread = await resolveFacebookThread(parsed.data.conversationId, parsed.data.resolved, parsed.data.requestId);
    return NextResponse.json({ archivedAt: thread.archivedAt });
  } catch (error) { return failure(error); }
}
