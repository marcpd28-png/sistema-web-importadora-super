import { prisma } from "../prisma";
import type { QueueSource } from "../social-advisor-queue";
import { safeSocialMessage, socialRequest, type SocialChannel, type SocialMessage, type SocialPage } from "../social-inbox";
import { classifyTurn } from "./segments";

// Read every incoming turn, including those followed immediately by an advisor
// reply. The conversation preview alone only exposes the last message.
async function scanChat(channel: SocialChannel, chat: QueueSource, since: number) {
  if (!/^\d{1,160}$/.test(chat.id)) return;
  const inboxes = chat.contactInboxes.filter(i => i.channel === channel);
  if (inboxes.length !== 1) return;
  const inbox = inboxes[0];
  if (Date.parse(inbox.lastIncomingMessageAt ?? "") < since) return;
  const params = new URLSearchParams({ perPage: "50" });
  for (let i = 0; i < 200; i++) {
    const page = await socialRequest<SocialPage<SocialMessage>>(`/conversations/${chat.id}/messages?${params}`);
    for (const m of page.data) {
      const at = Date.parse(m.createdAt);
      if (!(at >= since && at <= Date.now()) || m.contactInboxId !== inbox.id || m.messageType !== "incoming" ||
          m.deletedAt || m.systemEvent || !m.text?.trim() || safeSocialMessage(m).systemEvent) continue;
      await prisma.$transaction(tx => classifyTurn(tx, { channel, conversationId: chat.id }, m.text!, new Date(at)));
    }
    if (!page.nextCursor || page.data.some(m => Date.parse(m.createdAt) < since)) return;
    if (params.get("cursor") === page.nextCursor) break;
    params.set("cursor", page.nextCursor);
  }
  throw new Error("Incomplete segment history");
}

// Independent of the AI switch. Never advance past a failed page or call a
// delivery endpoint. Overlap covers provider lag and movement while paging.
export async function syncSocialSegments(channel: SocialChannel) {
  const started = new Date();
  const first = await prisma.botSegment.findFirst({
    where: { automatic: true, channels: { has: channel } },
    orderBy: { updatedAt: "asc" }, select: { updatedAt: true },
  });
  if (!first) return;
  const cursor = await prisma.botSegmentCursor.findUnique({ where: { channel } });
  const since = Math.max(first.updatedAt.getTime(), (cursor?.since.getTime() ?? 0) - 30_000);
  const params = new URLSearchParams({ channel, botCategory: "all", perPage: "50" });
  for (let i = 0; i < 200; i++) {
    const page = await socialRequest<SocialPage<QueueSource>>("/conversations?" + params);
    for (const chat of page.data) {
      if (Date.parse(chat.lastActivityAt || chat.createdAt) >= since) await scanChat(channel, chat, since);
    }
    const oldest = page.data.at(-1);
    if (!page.nextCursor || (oldest && Date.parse(oldest.lastActivityAt || oldest.createdAt) < since)) {
      await prisma.botSegmentCursor.upsert({
        where: { channel }, create: { channel, since: started }, update: { since: started },
      });
      return;
    }
    if (params.get("cursor") === page.nextCursor) break;
    params.set("cursor", page.nextCursor);
  }
  throw new Error("Incomplete segment scan");
}
