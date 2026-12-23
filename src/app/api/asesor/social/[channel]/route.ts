import { assertSocialOwner } from "@/lib/social-control";
import { socialListPage, listAdvisorQueue, requireSocialQueueAccess, markQueueHumanReply } from "@/lib/social-advisor-queue";
import { NextRequest, NextResponse } from "next/server";
import { getMessageCenterSession } from "@/lib/auth";
import {
  parseSocialChannel,
  refreshSocialConversationProfiles,
  sendSocialReply,
  socialConnectionStatus,
  socialRequest,
  SocialInboxError,
  type SocialConversation,
  type SocialPage,
} from "@/lib/social-inbox";
import { z } from "zod";
import { socialConversationHistory } from "@/lib/social-inbox-history";
import { createPreparedHistories } from "@/lib/prepared-histories";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { createAdvisorVersions } from "@/lib/advisor-history-versions";
import { saveSocialAuthor } from "@/lib/social-message-authors";

export const dynamic = "force-dynamic";

const prepared = createPreparedHistories<Awaited<ReturnType<typeof socialConversationHistory>>>();
const versions = createAdvisorVersions();

type Context = { params: Promise<{ channel: string }> };

function failure(error: unknown) {
  return NextResponse.json(
    { error: error instanceof SocialInboxError ? error.message : "No se pudo cargar la mensajería." },
    { status: error instanceof SocialInboxError ? error.status : 500 },
  );
}

function sameOrigin(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get("origin") || "");
    return ["https:", "http:"].includes(origin.protocol) && origin.host === request.headers.get("host")?.toLowerCase();
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest, context: Context) {
  const session = await getMessageCenterSession();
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
    if (cursor) {
      if (cursor.length > 2000) throw new SocialInboxError("Cursor no válido.", 400);
      query.set("cursor", cursor);
    }
    if (id) {
      const started = performance.now();
      const revision = await requireSocialQueueAccess(session, channel, id);
      const fresh = request.nextUrl.searchParams.get("fresh") === "1";
      const prepare = request.headers.get("X-Inbox-Prepare") === "1";
      const intent = request.headers.get("X-Inbox-Intent");
      const eligible = session.role === "ASESOR" && channel === "messenger" && !cursor && !fresh &&
        revision && intent && /^[a-f0-9-]{36}$/.test(intent);
      const clientScope = request.headers.get("X-Inbox-Scope");
      const incremental = clientScope !== null && session.role === "ASESOR" && channel === "messenger" && !cursor && !prepare;
      const scope = eligible || incremental ? await inboxDraftScope() : undefined;
      if (clientScope !== null && (!incremental || clientScope !== scope || scope === "anonymous")) {
        return new NextResponse(null, { status: 403, headers: { "Cache-Control": "no-store" } });
      }
      const versionKey = JSON.stringify([scope, session.userId, id]);
      const known = request.headers.get("X-Inbox-Known");
      if (incremental && !fresh && revision && request.headers.get("X-Inbox-Validate") === "1" &&
          versions.unchanged(versionKey, known, revision)) {
        return new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store", "Server-Timing": "validated" } });
      }
      const key = JSON.stringify([session.userId, id, revision, intent]);
      const authorized = performance.now();
      if (prepare) {
        if (!scope || scope === "anonymous") return new NextResponse(null, { status: 400 });
        const pending = socialConversationHistory(channel, id);
        prepared.prepare(scope, key, pending);
        await pending;
        // Never deliver a transcript to the browser on hover.
        return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      }
      const ready = scope && scope !== "anonymous" ? prepared.take(scope, key) : undefined;
      const page = await (ready ?? socialConversationHistory(channel, id, cursor, fresh));
      const loaded = performance.now();
      // A slow provider response can outlive an assignment.
      const finalRevision = await requireSocialQueueAccess(session, channel, id);
      const body = incremental && revision && finalRevision === revision
        ? versions.encode(versionKey, known, revision, page) : page;
      if (!body) return new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
      return NextResponse.json(body, { headers: {
        "Cache-Control": "no-store",
        "Server-Timing": `access;dur=${(authorized - started + performance.now() - loaded).toFixed(1)}, history;dur=${(loaded - authorized).toFixed(1)}${ready ? ", prepared" : ""}`,
      } });
    }

    const view = request.nextUrl.searchParams.get("view") || "inbox";
    if (view !== "inbox" && view !== "pending" && view !== "unanswered") {
      throw new SocialInboxError("Vista de conversaciones no válida.", 400);
    }
    const keyword = request.nextUrl.searchParams.get("keyword")?.slice(0, 100) || "";
    if (channel === "messenger" || view === "unanswered") {
      return NextResponse.json(await listAdvisorQueue(channel === "tiktok" ? { shared: channel } : session.userId, view, keyword, cursor),
        { headers: { "Cache-Control": "no-store" } });
    }
    query.set("channel", channel);
    query.set("botCategory", "all");
    if (keyword) query.set("keyword", keyword);
    const page = await socialRequest<SocialPage<SocialConversation>>(`/conversations?${query}`);
    const conversations = await refreshSocialConversationProfiles(page.data, channel);
    const visible = conversations.filter(c => view === "pending" ? !c.botEnabled : c.botEnabled);
    return NextResponse.json(await socialListPage(channel, visible, page.nextCursor, keyword),
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

const sendSchema = z.object({
  conversationId: z.string().regex(/^\d+$/),
  text: z.string().trim().max(1000).default(""),
  requestId: z.string().uuid(),
  mediaFileId: z.string().regex(/^\d+$/).optional(),
}).refine((value) => value.text || value.mediaFileId);

export async function POST(request: NextRequest, context: Context) {
  const session = await getMessageCenterSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origen no autorizado." }, { status: 403 });

  try {
    const channel = parseSocialChannel((await context.params).channel);
    const parsed = sendSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Escribe hasta 1000 caracteres o adjunta un archivo." }, { status: 400 });
    await requireSocialQueueAccess(session, channel, parsed.data.conversationId);
    const { conversationId, text, requestId, mediaFileId } = parsed.data;
    await assertSocialOwner(session,channel,conversationId);
    const message = await sendSocialReply(channel, conversationId, text, requestId, mediaFileId,
      messageId => saveSocialAuthor(channel, conversationId, messageId, session.name));
    await markQueueHumanReply(conversationId, message, channel);
    return NextResponse.json({ message });
  } catch (error) {
    return failure(error);
  }
}
