import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { transferQueueConversations } from "@/lib/social-advisor-queue";
import { SocialInboxError } from "@/lib/social-inbox";
import { notifyTransfer } from "@/lib/advisor-transfer-events";

const selection = z.object({
  conversationIds: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(60),
  sourceId: z.string().min(1).max(191).optional(),
  advisorId: z.string().min(1).max(191),
});

export async function POST(request: NextRequest) {
  const session = await getMessageCenterSession();
  if (!session || !sameHost(request)) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  const input = selection.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Revisa la selección." }, { status: 400 });
  const sourceId = session.role === "ADMIN" ? input.data.sourceId : session.userId;
  if (!sourceId) return NextResponse.json({ error: "Selecciona la bandeja de origen." }, { status: 400 });
  try {
    const count = await transferQueueConversations(input.data.conversationIds, sourceId, input.data.advisorId);
    notifyTransfer(sourceId, input.data.advisorId, input.data.conversationIds);
    return NextResponse.json({ count });
  } catch (error) {
    return NextResponse.json({ error: error instanceof SocialInboxError ? error.message : "No se pudo transferir la selección." },
      { status: error instanceof SocialInboxError ? error.status : 500 });
  }
}

function sameHost(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get("origin") || "");
    return ["https:", "http:"].includes(origin.protocol) && origin.host === request.headers.get("host");
  } catch { return false; }
}
