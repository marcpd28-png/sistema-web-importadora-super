import { socialAttachmentIndex, socialAttachmentScope } from "@/lib/social-attachment-index";
import { queueOwners, markQueueHumanReply } from "@/lib/social-advisor-queue";
import { NextRequest, NextResponse } from "next/server";
import { getMessagingOwnerSession } from "@/lib/auth";
import { dedupeSocialMessages, enableSocialBot, parseSocialChannel, refreshSocialConversationProfiles, socialConversationDisplayName, socialRequest, socialConversation, socialConnectionStatus, safeSocialMessage, sendSocialReply, SocialInboxError, type SocialPage, type SocialConversation, type SocialMessage } from "@/lib/social-inbox";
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
      const { conversation, inbox } = await socialConversation(id, channel);
      const mediaObservedAt = Date.now();
      const page = await socialRequest<SocialPage<SocialMessage>>(`/conversations/${id}/messages?${query}`);
      socialAttachmentIndex.remember(socialAttachmentScope(channel), id, inbox.id, page.data, mediaObservedAt);
      const channelMessages = page.data.filter(m => m.contactInboxId === inbox.id);
      return NextResponse.json({ ...page, data: dedupeSocialMessages(channelMessages).map(message => safeSocialMessage(message, { channel, conversationId: id })), botEnabled: conversation.botEnabled }, { headers: { "Cache-Control": "no-store" } });
    }
    query.set("channel", channel);
    query.set("botCategory", "all");
    const view = request.nextUrl.searchParams.get("view") || "inbox";
    if (view !== "inbox" && view !== "pending") {
      throw new SocialInboxError("Vista de conversaciones no válida.", 400);
    }
    const keyword = request.nextUrl.searchParams.get("keyword");
    if (keyword) query.set("keyword", keyword.slice(0, 100));
    const page = await socialRequest<SocialPage<SocialConversation>>(`/conversations?${query}`);
    // Contacts imported before Facebook profile data is available are stored as
    // "Cliente" by the provider. Refresh only those Messenger profiles; the
    // adapter applies its own cooldown and the helper caps concurrent calls.
    const conversations = await refreshSocialConversationProfiles(page.data, channel);
    const owners = channel === "messenger" ? await queueOwners(conversations.map(c=>c.id)) : new Map<string,string>();
    // Only expose display fields, never provider auth or contact attributes.
    return NextResponse.json({ data: conversations
      .filter(c => c.contactInboxes.some(i => i.channel === channel))
      // A disabled ChatbotX conversation is a durable human handoff. Keep it
      // out of the active inbox until an adviser intentionally reactivates it.
      .filter(c => view === "pending" ? !c.botEnabled : true)
      .map(c => ({
      id: c.id, assignedAdvisorName: owners.get(c.id) || null, name: socialConversationDisplayName(c, channel), botEnabled: c.botEnabled,
      preview: c.messages?.find(m => c.contactInboxes.some(i => i.channel === channel && i.id === m.contactInboxId))?.text || "Conversación",
    })), nextCursor: page.nextCursor }, { headers: { "Cache-Control": "no-store" } });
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
    const message = await sendSocialReply(channel, conversationId, text, requestId, mediaFileId);
    if (channel === "messenger") await markQueueHumanReply(conversationId, text);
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
    const parsed = enableBotSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Solicitud de reactivación no válida." }, { status: 400 });
    await enableSocialBot(channel, parsed.data.conversationId, parsed.data.requestId);
    return NextResponse.json({ botEnabled: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
