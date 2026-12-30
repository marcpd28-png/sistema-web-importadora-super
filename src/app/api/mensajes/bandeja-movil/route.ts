import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { advisorHue } from "@/lib/advisor-color";
import { webDisplayName } from "@/lib/web-contact";
import type { MobileChannelPage } from "@/lib/mobile-inbox";
import { getConversations, UNASSIGNED_ADVISOR_FILTER } from "@/lib/messages-service";
import { listAdvisorQueue } from "@/lib/social-advisor-queue";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const querySchema = z.object({
  channel: z.enum(["whatsapp", "web", "messenger", "tiktok"]),
  view: z.enum(["pending", "all", "mine", "withoutHuman", "online"]).default("pending"),
  responsibility: z.enum(["all", "mine", "unassigned"]).default("all"),
  order: z.enum(["wait", "activity"]).default("wait"),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

export async function GET(request: NextRequest) {
  const session = await getMessageCenterSession();
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403, headers });
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Revisa los filtros." }, { status: 400, headers });

  const { channel, q, page, view, order } = parsed.data;
  if (view === "online" && channel !== "web") return new NextResponse(null, { status: 400, headers });
  const byActivity = order === "activity";
  const responsibility = view === "mine" ? "mine" : parsed.data.responsibility;
  const mine = responsibility === "mine" ? session.userId : null;
  const unassigned = responsibility === "unassigned";
  const advisorId = session.role === "ASESOR" ? session.userId : undefined;
  const pending = view === "pending";
  const limit = 30;

  try {
    let data: MobileChannelPage;
    if (channel === "whatsapp" || channel === "web") {
      const assignedUserId = mine ?? (unassigned ? UNASSIGNED_ADVISOR_FILTER : undefined);
      const result = await getConversations({
        channel: channel === "web" ? "WEB" : "WHATSAPP",
        search: q || undefined,
        unanswered: pending,
        onlineOnly: view === "online",
        withoutHuman: view === "withoutHuman",
        assignedUserId,
        includeTotal: false,
        page,
        limit,
      }, { advisorId, mobile: true, byActivity });
      const counts = result.replyCounts;
      data = {
        rows: result.items.map(chat => ({
          id: chat.id, channel, name: channel === "web" ? webDisplayName(chat.contact.name) : chat.contact.name,
          phone: channel === "web" ? chat.webInboxPhone ?? undefined : undefined,
          preview: chat.lastMessage?.content?.trim().slice(0, 180) ||
            (chat.lastMessage && chat.lastMessage.messageType !== "TEXT" ? "Archivo adjunto" : ""),
          assignee: chat.assignedUserId === session.userId ? "Yo" : chat.assignedUser?.name ?? null,
          pendingSince: chat.replyPendingSince?.getTime() ?? null,
          activityAt: chat.lastMessageAt?.getTime() ?? chat.createdAt.getTime(),
        })),
        pendingCount: counts?.total ?? 0,
        next: result.hasMore && page < 10000 ? page + 1 : null,
      };
    } else {
      if (!process.env.SOCIAL_INBOX_API_TOKEN) {
        return NextResponse.json({ error: "El canal no está conectado." }, { status: 503, headers });
      }
      const scope = channel === "tiktok" ? { shared: "tiktok" as const, viewer: advisorId }
        : advisorId ?? { admin: true as const, advisorId: mine };
      const result = await listAdvisorQueue(scope, pending ? "unanswered" : view === "withoutHuman" ? view : "inbox", q,
        page === 1 ? null : String((page - 1) * limit),
        { mine, unassigned, viewer: session.userId, byActivity });
      data = {
        rows: result.data.map(chat => ({
          id: chat.id, channel, name: chat.name, preview: chat.preview.slice(0, 180),
          assignee: chat.assignedAdvisorName ?? null,
          pendingSince: chat.pendingSince,
          activityAt: chat.activityAt,
        })),
        pendingCount: result.replyCounts.total,
        next: result.nextCursor && page < 10000 ? page + 1 : null,
      };
    }
    // Los cuatro canales sustituyen el nombre propio por «Yo».
    const viewerHue = advisorHue(session.name);
    for (const row of data.rows) {
      if (row.assignee === "Yo") row.assigneeHue = viewerHue;
    }
    return NextResponse.json(data, { headers });
  } catch (error) {
    console.error("Error cargando canal de bandeja móvil:", channel, error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "No se pudo actualizar el canal." }, { status: 503, headers });
  }
}
