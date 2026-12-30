import { NextRequest, NextResponse } from "next/server";
import { canManageMessaging, getMessageCenterSession } from "@/lib/auth";
import { getConversations, getConversationsSchema, transferConversations } from "@/lib/messages-service";
import { ConversationAssignmentError } from "@/lib/conversation-assignment";
import { z } from "zod";

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await getMessageCenterSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  try {
    const searchParams = request.nextUrl.searchParams;

    const query = {
      search: searchParams.get("search") || undefined,
      q: searchParams.get("q") || undefined,
      phone: searchParams.get("phone") || undefined,
      date: searchParams.get("date") || undefined,
      dateFrom: searchParams.get("dateFrom") || undefined,
      dateTo: searchParams.get("dateTo") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      status: searchParams.get("status") || undefined,
      channel: searchParams.get("channel") || undefined,
      webArchive: session.role === "ADMIN" ? searchParams.get("webArchive") || undefined : undefined,
      onlineOnly: searchParams.get("onlineOnly") || undefined,
      includeSimulated: session.role === "ASESOR" ? undefined : searchParams.get("includeSimulated") || undefined,
      unreadOnly: searchParams.get("unreadOnly") || undefined,
      unanswered: searchParams.get("unanswered") || undefined,
      withoutHuman: searchParams.get("withoutHuman") || undefined,
      openConversationId: searchParams.get("openConversationId") || undefined,
      botEnabled: searchParams.get("botEnabled") || undefined,
      assignedUserId: session.role === "ADMIN" ? searchParams.get("assignedUserId") || undefined : undefined,
      includeTotal: searchParams.get("includeTotal") || undefined,
      page: searchParams.get("page") || undefined,
      limit: searchParams.get("limit") || undefined,
    };

    const validatedQuery = getConversationsSchema.parse(query);
    const result = await getConversations(
      validatedQuery,
      session.role === "ASESOR" ? { advisorId: session.userId } : undefined,
    );

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid request parameters", details: error.issues }, { status: 400 });
    }
    console.error("Error fetching conversations:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const bulkTransferSchema = z.object({
  action: z.literal("transfer"),
  advisorId: z.string().trim().min(1).max(191),
  conversationIds: z.array(z.string().trim().min(1).max(191)).min(1).max(60),
});

export async function POST(request: NextRequest) {
  const session = await getMessageCenterSession();
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });

  try {
    const origin = new URL(request.headers.get("origin") || "");
    if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== request.headers.get("host")?.toLowerCase()) throw new Error();
  } catch {
    return NextResponse.json({ error: "Origen no autorizado." }, { status: 403 });
  }

  try {
    const input = bulkTransferSchema.parse(await request.json());
    const result = await transferConversations(input.conversationIds, input.advisorId, {
      id: session.userId,
      isMessagingOwner: canManageMessaging(session),
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ConversationAssignmentError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Revisa las conversaciones y el asesor seleccionado." }, { status: 400 });
    }
    console.error("bulk_conversation_transfer_failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "No se pudo derivar las conversaciones." }, { status: 500 });
  }
}
