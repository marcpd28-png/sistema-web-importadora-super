import { assertSocialResponder, controlSocial } from "@/lib/social-control";
import { socialListPage, listAdvisorQueue, markQueueHumanReply } from "@/lib/social-advisor-queue";
import { after, NextRequest, NextResponse } from "next/server";
import { getMessagingOwnerSession } from "@/lib/auth";
import { parseSocialChannel, refreshSocialConversationProfiles, socialRequest, socialConnectionStatus, sendSocialReply, SocialInboxError, type SocialPage, type SocialConversation } from "@/lib/social-inbox";
import { socialConversationHistory } from "@/lib/social-inbox-history";
import { saveSocialAuthor } from "@/lib/social-message-authors";
import { z } from "zod";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ channel: string }> };
function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof SocialInboxError ? error.message : "No se pudo cargar la mensajería." },
    { status: error instanceof SocialInboxError ? error.status : 500 });
}
function sameOrigin(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get("origin") || "");
    return ["https:", "http:"].includes(origin.protocol) && origin.host === request.headers.get("host")?.toLowerCase();
  } catch {
    // Missing or malformed browser origin fails closed.
    return false;
  }
}
export async function GET(request: NextRequest, context: Context) {
  const session = await getMessagingOwnerSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  try {
    const channel = parseSocialChannel((await context.params).channel);
    if (request.nextUrl.searchParams.get("status") === "1") {
      return NextResponse.json(await socialConnectionStatus(channel), { headers: { "Cache-Control": "no-store" } });
    }
    const id = request.nextUrl.searchParams.get("conversationId");
    const cursor = request.nextUrl.searchParams.get("cursor");
    const query = new URLSearchParams({ perPage: "50" });
    if (cursor) { if (cursor.length > 2000) throw new SocialInboxError("Cursor no válido.", 400); query.set("cursor", cursor); }
    if (id) {
      const page = await socialConversationHistory(channel, id, cursor, request.nextUrl.searchParams.get("fresh") === "1");
      return NextResponse.json(page, { headers: { "Cache-Control": "no-store" } });
    }
    query.set("channel", channel);
    query.set("botCategory", "all");
    const view = request.nextUrl.searchParams.get("view") || "inbox";
    if (view !== "inbox" && view !== "pending" && view !== "unanswered" && view !== "withoutHuman") {
      throw new SocialInboxError("Vista de conversaciones no válida.", 400);
    }
    const keyword = request.nextUrl.searchParams.get("keyword")?.slice(0, 100) || "";
    const advisorId = request.nextUrl.searchParams.get("assignedUserId") || null;
    if (view === "withoutHuman" || view === "unanswered" || (channel === "messenger" && advisorId)) {
      return NextResponse.json(await listAdvisorQueue(channel === "tiktok" ? { shared: channel } : { admin: true, advisorId }, view, keyword, cursor),
        { headers: { "Cache-Control": "no-store" } });
    }
    if (keyword) query.set("keyword", keyword);
    const page = await socialRequest<SocialPage<SocialConversation>>(`/conversations?${query}`);
    // Contacts imported before Facebook profile data is available are stored as
    // "Cliente" by the provider. Refresh only those Messenger profiles; the
    // adapter applies its own cooldown and the helper caps concurrent calls.
    const conversations = page.data;
    after(async () => { await refreshSocialConversationProfiles(conversations, channel); });
    const visible = conversations.filter(c => view !== "pending" || !c.botEnabled);
    return NextResponse.json(await socialListPage(channel, visible, page.nextCursor, keyword),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
const sendSchema = z.object({ conversationId: z.string().regex(/^\d+$/), text: z.string().trim().max(1000).default(""), requestId: z.string().uuid(), mediaFileId: z.string().regex(/^\d+$/).optional() }).refine(value => value.text || value.mediaFileId);
const enableBotSchema = z.object({ conversationId: z.string().regex(/^\d+$/), requestId: z.string().uuid() }).strict();
export async function POST(request: NextRequest, context: Context) {
  const session = await getMessagingOwnerSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  if (!sameOrigin(request)) return NextResponse.json({ error: "Origen no autorizado." }, { status: 403 });
  try {
    const channel = parseSocialChannel((await context.params).channel);
    const parsed = sendSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Escribe hasta 1000 caracteres o adjunta un archivo." }, { status: 400 });
    const { conversationId, text, requestId, mediaFileId } = parsed.data;
    await assertSocialResponder(session,channel,conversationId);
    const message = await sendSocialReply(channel, conversationId, text, requestId, mediaFileId,
      messageId => saveSocialAuthor(channel, conversationId, messageId, session.name));
    await markQueueHumanReply(conversationId, message, channel);
    return NextResponse.json({ message });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: NextRequest, context: Context) {
  const session = await getMessagingOwnerSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  if (!sameOrigin(request)) return NextResponse.json({ error: "Origen no autorizado." }, { status: 403 });
  try {
    const channel = parseSocialChannel((await context.params).channel);
    if (channel === "messenger") return NextResponse.json({ error: "Messenger requiere revisión humana." }, { status: 409 });
    const parsed = enableBotSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Solicitud de reactivación no válida." }, { status: 400 });
    await controlSocial(session,channel,parsed.data.conversationId,"resume");
    return NextResponse.json({ botEnabled: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
